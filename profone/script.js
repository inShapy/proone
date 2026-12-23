/* ============================================================
   profone 表白单页 · 交互与动画
   整体流程：
   初始弹窗 → 同意 → 星空 / 全屏流星雨 / 中央心跳爱心
   → 白色雪花粒子依次聚合成七句诗并逐句跳动
   → 爱心中央浮出“我会一直陪着你” → 循环等待点击
   → 点击后全屏播放 two.mp4
   ============================================================ */

(() => {
  'use strict';

  // ============================================================
  // 0. 可替换素材与文案配置
  // ============================================================

  // 【可替换：背景音乐】默认使用 profone 目录下的 bgm.mp3。
  // 想换音乐时，把同名文件放进本目录，或只改这里引号中的文件名即可。
  const BGM_FILE = './bgm.mp3';

  // 【可替换：点击后播放的视频】默认使用 profone 目录下的 two.mp4。
  // 想换视频时，把同名文件放进本目录，或只改这里引号中的文件名即可。
  const VIDEO_FILE = './two.mp4';

  // 【兼容备用】原来的 two.mp4 是 HEVC/H.265 编码，有些浏览器（如内置 Chromium）
  // 没有 HEVC 解码器。找不到 HEVC 支持时，自动改播同目录下内容相同的 H.264 兼容版；
  // 如果不需要兼容版，把下面的字符串改成空字符串 '' 即可关闭这个备用分支。
  const VIDEO_FALLBACK_FILE = './two.h264.mp4';

  // 需要由白色雪花粒子依次聚合、跳动出现的七句台词
  const LINES = [
    '旧年落幕',
    '钟声敲响',
    '在奔赴2027的零点',
    '愿岁岁有你在身旁',
    '新的一年',
    '我的第一心动',
    '依旧是你',
  ];

  // 最后出现在爱心正中央的告白
  const FINAL_WORD = '我会一直陪着你';

  // 第一次、第二次点“不同意”时的质问 / 撒娇文案
  const DECLINE_TEXT_ONE =
    '真的舍得吗？我把鼓起勇气想说的话，都藏进了这片只为你准备的星空里。';
  const DECLINE_TEXT_TWO =
    '好啦，不给你反悔的机会了。现在，只剩“同意”可以选哦 ♡';

  // 各阶段停留时长（毫秒），时间线全部由它控制，方便统一调节节奏
  const TIMING = Object.freeze({
    intro: 1000,          // 爱心登场、第一句开始前的静谧星空
    form: 1020,           // 雪花飞向目标、聚成文字
    particleBounce: 560,  // 成形的雪花文字轻轻跳一下
    lineHold: 620,        // 雪字定格欣赏，随后开始下一句
    declineLeave: 430,    // “不同意”消失动画
    finalGap: 360,        // 最后一句之后，等待心跳的间隙
    finalReveal: 1900,    // 爱心里的最终告白浮现
  });

  // 雪花文字所用字体（与 style.css 中 .poem-line 的字体保持一致）
  const POEM_FONT_FAMILY =
    '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
  const TAU = Math.PI * 2;

  // ============================================================
  // 1. DOM 节点与状态
  // ============================================================

  const byId = (id) => document.getElementById(id);

  const gate = byId('gate');
  const gateEyebrow = byId('gateEyebrow');
  const gateText = byId('gateText');
  const gateActions = byId('gateActions');
  const btnAgree = byId('btnAgree');
  const btnDecline = byId('btnDecline');

  const stage = byId('stage');
  const skyCanvas = byId('skyCanvas');
  const heartWrap = byId('heartWrap');
  const finalMessage = byId('finalMessage');
  const videoLayer = byId('videoLayer');
  const video = byId('romanceVideo');
  const notice = byId('notice');
  const srStatus = byId('srStatus');
  const bgm = byId('bgm');
  const poem = document.querySelector('.poem');
  const poemLines = Array.from(document.querySelectorAll('.poem-line'));

  const ctx = skyCanvas ? skyCanvas.getContext('2d') : null;
  const heartPulse = heartWrap ? heartWrap.querySelector('.heart-pulse') : null;

  if (
    !gate || !gateText || !gateActions || !btnAgree || !btnDecline ||
    !stage || !skyCanvas || !ctx || !heartWrap || !heartPulse ||
    !finalMessage || !videoLayer || !video || !notice || !bgm || !poem ||
    poemLines.length !== LINES.length
  ) {
    console.warn('表白页面缺少必要的 DOM 节点，请检查 index.html 是否完整。');
    return;
  }

  // 离屏画布：既用来测量诗句宽度，也用来把文字采样成雪花粒子的目标点
  const samplerCanvas = document.createElement('canvas');
  const samplerCtx = samplerCanvas.getContext('2d', { willReadFrequently: true });
  if (!samplerCtx) return;

  const state = {
    started: false,
    declines: 0,
    // gate：弹窗中；intro：开场；poem：雪花诗句阶段；final：等待点击；video：播放视频
    phase: 'gate',
    bgmFailed: false,
    bgmNotified: false,
    videoAttempt: 0,
    videoFallbackActive: false,
  };

  // 会随着窗口大小变化的画布尺寸（单位：CSS 像素）
  let width = Math.max(1, window.innerWidth);
  let height = Math.max(1, window.innerHeight);
  let dpr = 1;
  let lastFrame = 0;
  let skyRunning = false;

  let noticeTimer = 0;
  let resizeTimer = 0;

  /** @type {Array<{x:number,y:number,r:number,base:number,speed:number,phase:number,rgb:string,sway:number}>} */
  const stars = [];

  /** @type {Array<Record<string, number>>} */
  const meteors = [];

  /**
   * 雪花粒子池。每颗粒子是真实参与“聚字”的：有目标时被 Spring 拉向文字像素点，
   * 没有目标时像真正的小雪一样慢慢飘落；新旧句子复用同一批粒子。
   * @type {Array<Record<string, any>>}
   */
  const snow = [];
  let snowLineIndex = -1;
  /** @type {CanvasRenderingContext2D | null} 仅为兼容声明，实际使用上面的 ctx */
  const drawCtx = ctx;
  let dotSprite = null;
  let flakeSprite = null;

  // ============================================================
  // 2. 小提示 / 背景音乐 / 视频
  // ============================================================

  /** 在顶部短暂显示一条提示（例如素材缺失），不会打断动画。 */
  function showNotice(text, duration = 4800) {
    notice.textContent = text;
    notice.classList.add('is-visible');
    window.clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => {
      notice.classList.remove('is-visible');
    }, duration);
  }

  /** 背景音乐缺失时只提醒一次，绝不让音乐问题阻断整场动画。 */
  function notifyBgmIssue() {
    if (!state.started || state.bgmNotified) return;
    state.bgmNotified = true;
    showNotice('缺少 bgm.mp3，星空动画会继续播放。', 4800);
  }

  /** 用户点击“同意”时（用户手势内）开始播放循环背景音乐。 */
  function playBgm() {
    if (state.bgmFailed) {
      notifyBgmIssue();
      return;
    }
    try {
      const result = bgm.play();
      if (result && typeof result.catch === 'function') {
        result.catch((error) => {
          if (error && error.name === 'AbortError') return;
          // 浏览器自动播放策略拦截时，等下一次用户点击再试，不当作文件缺失
          if (error && error.name === 'NotAllowedError') return;
          state.bgmFailed = true;
          notifyBgmIssue();
        });
      }
    } catch (error) {
      state.bgmFailed = true;
      notifyBgmIssue();
    }
  }

  /** 视频开始前把背景音乐收起来，避免两路声音互相打架。 */
  function pauseBgm() {
    try {
      if (!bgm.paused) bgm.pause();
    } catch (error) {
      console.warn('暂停背景音乐失败：', error);
    }
  }

  /** 设置媒体地址；可替换文件名集中在本文件顶部的 BGM_FILE / VIDEO_FILE。 */
  function setupMedia() {
    bgm.src = BGM_FILE;
    bgm.loop = true;
    bgm.preload = 'auto';
    bgm.volume = 0.52;
    bgm.addEventListener('error', () => {
      state.bgmFailed = true;
      notifyBgmIssue();
    });

    video.playsInline = true;
    video.preload = 'auto';
    video.addEventListener('ended', () => {
      if (state.phase === 'video') restoreFinalScene();
    });
    video.addEventListener('error', () => {
      if (state.phase === 'video') failVideo(video.error, state.videoAttempt);
    });

    // 首选始终是用户指定的 two.mp4（VIDEO_FILE）。
    // 如果当前浏览器明确表示不支持 HEVC，才提前切到 H.264 兼容版，避免点击后黑屏。
    video.src = VIDEO_FILE;
    const hevcSupport = video.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"');
    if (!hevcSupport && useVideoFallback()) {
      console.info('当前浏览器不支持 HEVC，已改用 two.h264.mp4 兼容版播放。');
    }
  }

  /**
   * 切换到 H.264 兼容版视频 two.h264.mp4。
   * 它由 two.mp4 转码而来，内容相同；原始 two.mp4 不会被替换或修改。
   */
  function useVideoFallback() {
    if (state.videoFallbackActive || !VIDEO_FALLBACK_FILE) return false;
    state.videoFallbackActive = true;
    video.src = VIDEO_FALLBACK_FILE;
    video.load();
    return true;
  }

  // ============================================================
  // 3. 初始弹窗：同意 / 不同意
  // ============================================================

  /** 更新弹窗里的质问文案，并让文字轻轻弹一下。 */
  function setGateText(text) {
    gateText.textContent = text;
    gateText.classList.remove('is-questioning');
    void gateText.offsetWidth; // 读取一次布局，强制重新触发 CSS 动画
    gateText.classList.add('is-questioning');
  }

  function handleDecline() {
    state.declines += 1;

    if (state.declines === 1) {
      // 第一次点“不同意”：弹出质问文案，两个按钮暂时都还在
      if (gateEyebrow) gateEyebrow.textContent = '再想一想，好不好？';
      setGateText(DECLINE_TEXT_ONE);
      gateActions.classList.remove('is-shaking');
      void gateActions.offsetWidth;
      gateActions.classList.add('is-shaking');
      return;
    }

    // 第二次点“不同意”：按钮迅速融化消失，从此只剩“同意”可继续
    btnDecline.disabled = true;
    btnDecline.classList.add('is-leaving');
    if (gateEyebrow) gateEyebrow.textContent = '这一次，只听你的“同意”';
    setGateText(DECLINE_TEXT_TWO);
    gateActions.classList.add('is-locked');
    window.setTimeout(() => {
      btnDecline.hidden = true;
      btnDecline.tabIndex = -1;
    }, TIMING.declineLeave);
    btnAgree.focus({ preventScroll: true });
  }

  gateActions.addEventListener('animationend', (event) => {
    if (event.animationName === 'actionsShake') {
      gateActions.classList.remove('is-shaking');
    }
  });

  /** 浏览器全屏必须放在用户点击的同步调用栈里，这里不做任何 await。 */
  function enterFullscreen() {
    const target = document.documentElement;
    const request = target.requestFullscreen;
    if (typeof request !== 'function') return;
    try {
      const result = request.call(target);
      if (result && typeof result.catch === 'function') {
        result.catch((error) => {
          // 某些浏览器/内置预览会拒绝全屏：不报错，舞台仍然铺满整个窗口
          console.warn('浏览器未允许全屏，将使用铺满窗口的动画：', error);
        });
      }
    } catch (error) {
      console.warn('当前环境不支持全屏，将使用铺满窗口的动画：', error);
    }
  }

  /** 点“同意”：收起弹窗 → 进入全屏 → 播放音乐 → 星空动画开始。 */
  function startExperience() {
    if (state.started) return;
    state.started = true;
    state.phase = 'intro';

    btnAgree.disabled = true;
    btnDecline.disabled = true;

    // 以下三步放在同一个点击事件里，这样全屏和音乐的调用都算“用户手势”
    enterFullscreen();
    playBgm();
    gate.classList.add('is-leaving');
    gate.setAttribute('aria-hidden', 'true');
    stage.classList.add('is-active');
    stage.setAttribute('aria-hidden', 'false');

    window.setTimeout(() => {
      gate.hidden = true;
    }, 900);

    initSky();
    runTimeline().catch((error) => {
      console.error('表白动画时间线出错：', error);
    });
  }

  // ============================================================
  // 4. 画布初始化与自适应布局
  // ============================================================

  /** 用小型离屏画布预渲染两套发光雪花贴图，主画布直接 drawImage，性能更好。 */
  function createSnowSprites() {
    dotSprite = document.createElement('canvas');
    dotSprite.width = 64;
    dotSprite.height = 64;
    const dg = dotSprite.getContext('2d');
    const dotGradient = dg.createRadialGradient(32, 32, 0, 32, 32, 32);
    dotGradient.addColorStop(0, 'rgba(255,255,255,1)');
    dotGradient.addColorStop(0.14, 'rgba(255,255,255,1)');
    dotGradient.addColorStop(0.34, 'rgba(225,240,255,0.82)');
    dotGradient.addColorStop(0.62, 'rgba(164,209,255,0.2)');
    dotGradient.addColorStop(1, 'rgba(130,186,255,0)');
    dg.fillStyle = dotGradient;
    dg.fillRect(0, 0, 64, 64);

    flakeSprite = document.createElement('canvas');
    flakeSprite.width = 64;
    flakeSprite.height = 64;
    const fg = flakeSprite.getContext('2d');
    fg.translate(32, 32);
    const glow = fg.createRadialGradient(0, 0, 0, 0, 0, 30);
    glow.addColorStop(0, 'rgba(255,255,255,0.62)');
    glow.addColorStop(0.38, 'rgba(202,228,255,0.22)');
    glow.addColorStop(1, 'rgba(170,215,255,0)');
    fg.fillStyle = glow;
    fg.beginPath();
    fg.arc(0, 0, 30, 0, TAU);
    fg.fill();

    fg.strokeStyle = 'rgba(248,252,255,0.97)';
    fg.lineWidth = 1.75;
    fg.lineCap = 'round';
    fg.lineJoin = 'round';
    fg.shadowColor = 'rgba(198,228,255,0.95)';
    fg.shadowBlur = 4;
    for (let arm = 0; arm < 6; arm += 1) {
      fg.save();
      fg.rotate((arm * Math.PI) / 3);
      fg.beginPath();
      fg.moveTo(0, 0);
      fg.lineTo(0, -23);
      fg.moveTo(0, -12);
      fg.lineTo(-6.5, -18.5);
      fg.moveTo(0, -12);
      fg.lineTo(6.5, -18.5);
      fg.moveTo(0, -18);
      fg.lineTo(-4, -22);
      fg.moveTo(0, -18);
      fg.lineTo(4, -22);
      fg.stroke();
      fg.restore();
    }
    fg.shadowBlur = 0;
    fg.fillStyle = '#ffffff';
    fg.beginPath();
    fg.arc(0, 0, 3, 0, TAU);
    fg.fill();
  }

  /**
   * 根据当前窗口与爱心位置，给七句诗排好队。
   * 诗句是上方一列居中的 flex 文本（未出场时 opacity: 0 / visibility: hidden，
   * 但仍占位），这样雪花采样的位置和最终定格的 DOM 诗句完全对得上。
   */
  function layoutPoem() {
    const heartRect = heartWrap.getBoundingClientRect();
    const count = poemLines.length;

    const topMin = Math.max(14, height * (height < 560 ? 0.03 : 0.055));
    const bottomMax = heartRect.top - Math.max(18, height * 0.036);
    const availHeight = Math.max(120, bottomMax - topMin);
    const availWidth = width * (width < 600 ? 0.9 : 0.84);

    // 行高 1.26、行间距约 0.18 倍字号：先按纵向空间求最大字号
    let fontSize = availHeight / (count * 1.26 + (count - 1) * 0.18);
    fontSize = Math.min(fontSize, width < 600 ? 40 : 70);
    fontSize = Math.max(16, fontSize);

    // 再按最宽的一句限制字号，保证“在奔赴2027的零点”在手机上也不会溢出
    if ('letterSpacing' in samplerCtx) samplerCtx.letterSpacing = '0px';
    samplerCtx.font = '700 ' + fontSize + 'px ' + POEM_FONT_FAMILY;
    let maxLineWidth = 0;
    for (const text of LINES) {
      const spacing = fontSize * 0.08;
      const measured = samplerCtx.measureText(text).width + text.length * spacing;
      if (measured > maxLineWidth) maxLineWidth = measured;
    }
    if (maxLineWidth > availWidth) {
      fontSize = Math.max(14, (fontSize * availWidth) / maxLineWidth);
    }

    const gap = Math.max(2, fontSize * 0.18);
    const totalHeight = fontSize * 1.26 * count + gap * (count - 1);
    const spare = Math.max(0, availHeight - totalHeight);

    poem.style.top = (topMin + spare * 0.38).toFixed(1) + 'px';
    poem.style.gap = gap.toFixed(1) + 'px';
    for (const line of poemLines) {
      line.style.fontSize = fontSize.toFixed(2) + 'px';
    }
  }

  /** 重新计算画布尺寸并重建星空/雪花粒子；resize 时会保留当前句子的目标。 */
  function resizeCanvas() {
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    skyCanvas.width = Math.round(width * dpr);
    skyCanvas.height = Math.round(height * dpr);
    // 之后所有绘制都用 CSS 像素坐标，由变换统一乘以设备像素比
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    layoutPoem();
    rebuildStars();
    rebuildMeteors(true);
    rebuildSnowPool();

    // 如果正在聚字时窗口大小变化，按新布局重新分配目标点
    if (snowLineIndex >= 0) assignSnowTargets(snowLineIndex, true);
  }

  function scheduleResize() {
    if (!state.started) return;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(resizeCanvas, 120);
  }

  // ============================================================
  // 5. 星空：背景星星 + 满屏下坠流星雨
  // ============================================================

  function rebuildStars() {
    stars.length = 0;
    const count = Math.min(320, Math.max(90, Math.round((width * height) / 5200)));
    for (let i = 0; i < count; i += 1) {
      const roll = Math.random();
      const tint = roll < 0.16 ? '255,214,230' : roll < 0.36 ? '196,220,255' : '236,242,255';
      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: Math.random() < 0.85 ? 0.45 + Math.random() * 1.05 : 1.25 + Math.random() * 1.45,
        base: 0.24 + Math.random() * 0.66,
        speed: 0.45 + Math.random() * 1.9,
        phase: Math.random() * TAU,
        rgb: tint,
        sway: Math.random() * TAU,
      });
    }
  }

  /**
   * 重置一颗流星：全部从画面的上方 / 右上方斜斜下坠，
   * 亮白色的头连着淡蓝色的长尾，速度、长度、粗细随机。
   */
  function resetMeteor(m, initial) {
    const small = width < 600;
    m.len = (small ? 66 : 116) + Math.random() * (small ? 120 : 290);
    m.speed = (small ? 330 : 520) + Math.random() * (small ? 390 : 660);
    const angle = 0.32 + (Math.random() - 0.5) * 0.16; // 与竖直方向夹角（弧度），偏左下坠
    m.vx = -Math.sin(angle) * m.speed;
    m.vy = Math.cos(angle) * m.speed;
    m.width = (small ? 0.8 : 1.05) + Math.random() * (small ? 1.15 : 2.0);
    m.alpha = 0.32 + Math.random() * 0.62;
    m.twinklePhase = Math.random() * TAU;
    m.twinkleSpeed = 2.2 + Math.random() * 3.6;
    m.lenRatio = m.len / m.speed;

    if (initial) {
      // 初始时就让一部分流星已经分布在屏幕各处，一进入马上就有“满屏”的流星雨
      m.x = Math.random() * (width * 1.14) - width * 0.03;
      m.y = Math.random() * (height + m.len * 0.7) - m.len * 0.55;
    } else {
      // 从顶部 / 右上方补充新的流星
      m.x = Math.random() * (width * 1.26) - width * 0.02;
      m.y = -m.len - Math.random() * height * 0.2;
    }
  }

  function rebuildMeteors(initial) {
    meteors.length = 0;
    const count = width < 600 ? 26 : Math.min(64, Math.max(34, Math.round(width / 28)));
    for (let i = 0; i < count; i += 1) {
      const meteor = {};
      resetMeteor(meteor, initial);
      meteors.push(meteor);
    }
  }

  function updateMeteors(dt) {
    for (const meteor of meteors) {
      meteor.x += meteor.vx * dt;
      meteor.y += meteor.vy * dt;
      // 头已经飞出画面（底部或左侧）后，回到天空重新出发
      if (meteor.y - meteor.len > height || meteor.x + meteor.len < 0) {
        resetMeteor(meteor, false);
      }
    }
  }

  function drawStars(time) {
    drawCtx.save();
    drawCtx.globalCompositeOperation = 'lighter';
    for (const star of stars) {
      const twinkle = 0.5 + 0.5 * Math.sin(time * star.speed + star.phase);
      const alpha = Math.max(0, star.base * (0.52 + 0.48 * twinkle));
      const x = star.x + Math.sin(time * 0.13 + star.sway) * 2.2;
      const y = star.y + Math.cos(time * 0.1 + star.sway) * 1.6;
      drawCtx.fillStyle = 'rgba(' + star.rgb + ',' + alpha.toFixed(3) + ')';
      drawCtx.beginPath();
      drawCtx.arc(x, y, star.r, 0, TAU);
      drawCtx.fill();

      // 大星星带一点十字星芒
      if (star.r > 1.5 && alpha > 0.35) {
        drawCtx.strokeStyle = 'rgba(' + star.rgb + ',' + (alpha * 0.42).toFixed(3) + ')';
        drawCtx.lineWidth = 0.55;
        drawCtx.beginPath();
        drawCtx.moveTo(x - star.r * 3.6, y);
        drawCtx.lineTo(x + star.r * 3.6, y);
        drawCtx.moveTo(x, y - star.r * 3.6);
        drawCtx.lineTo(x, y + star.r * 3.6);
        drawCtx.stroke();
      }
    }
    drawCtx.restore();
  }

  function drawMeteors(time) {
    drawCtx.save();
    drawCtx.globalCompositeOperation = 'lighter';
    drawCtx.lineCap = 'round';

    for (const meteor of meteors) {
      const dx = meteor.vx / meteor.speed;
      const dy = meteor.vy / meteor.speed;
      const tailX = meteor.x - dx * meteor.len;
      const tailY = meteor.y - dy * meteor.len;
      const alpha = Math.max(
        0,
        Math.min(1, meteor.alpha + Math.sin(time * meteor.twinkleSpeed + meteor.twinklePhase) * 0.1)
      );

      // 尾巴外沿的淡蓝柔光
      drawCtx.strokeStyle = 'rgba(134,186,255,' + (alpha * 0.11).toFixed(3) + ')';
      drawCtx.lineWidth = meteor.width * 4.6;
      drawCtx.beginPath();
      drawCtx.moveTo(tailX, tailY);
      drawCtx.lineTo(meteor.x, meteor.y);
      drawCtx.stroke();

      // 由透明到亮白的拖尾
      const gradient = drawCtx.createLinearGradient(tailX, tailY, meteor.x, meteor.y);
      gradient.addColorStop(0, 'rgba(145,190,255,0)');
      gradient.addColorStop(0.42, 'rgba(160,204,255,' + (alpha * 0.26).toFixed(3) + ')');
      gradient.addColorStop(0.82, 'rgba(228,242,255,' + (alpha * 0.86).toFixed(3) + ')');
      gradient.addColorStop(1, 'rgba(255,255,255,' + alpha.toFixed(3) + ')');
      drawCtx.strokeStyle = gradient;
      drawCtx.lineWidth = meteor.width;
      drawCtx.beginPath();
      drawCtx.moveTo(tailX, tailY);
      drawCtx.lineTo(meteor.x, meteor.y);
      drawCtx.stroke();

      // 最前端的星芒亮点
      if (dotSprite) {
        const size = meteor.width * 11;
        drawCtx.globalAlpha = alpha;
        drawCtx.drawImage(dotSprite, meteor.x - size / 2, meteor.y - size / 2, size, size);
        drawCtx.globalAlpha = 1;
      }
    }
    drawCtx.restore();
  }

  // ============================================================
  // 6. 雪花粒子池与“粒子聚字”
  // ============================================================

  function rebuildSnowPool() {
    snow.length = 0;
    const count = width < 700 ? 1200 : Math.min(2600, Math.max(1400, Math.round((width * height) / 800)));
    for (let i = 0; i < count; i += 1) {
      const flake = Math.random() < 0.17;
      const stiffness = 20 + Math.random() * 18;
      snow.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 12,
        vy: 14 + Math.random() * 26,
        hasTarget: false,
        tx: 0,
        ty: 0,
        flake,
        r: flake ? 2.8 + Math.random() * 2.8 : 0.95 + Math.random() * 1.7,
        baseAlpha: flake ? 0.52 + Math.random() * 0.32 : 0.44 + Math.random() * 0.38,
        phase: Math.random() * TAU,
        twinkle: 0.8 + Math.random() * 2.4,
        stiffness,
        // 阻尼取临界阻尼的一定比例，让粒子快速靠近目标又带一点轻盈的回弹
        damping: 2 * Math.sqrt(stiffness) * (0.58 + Math.random() * 0.14),
        wobble: 16 + Math.random() * 38,
        fallSpeed: 14 + Math.random() * 32,
        wind: (Math.random() - 0.5) * 16,
        relax: 0.55 + Math.random() * 0.7,
        bounceAt: 0,
        bouncePower: 0,
      });
    }
    snowLineIndex = -1;
  }

  /**
   * 把某一句诗画到离屏画布上，按 alpha 采样出雪花需要站的点，返回全局坐标。
   * 采样步长在手机上是 1px、桌面上是 2px，并把点随机打乱让雪花从四面八方聚来。
   */
  function sampleLineTargets(index) {
    const lineEl = poemLines[index];
    const text = LINES[index];
    const rect = lineEl.getBoundingClientRect();
    const computed = window.getComputedStyle(lineEl);
    const fontSize = parseFloat(computed.fontSize) || 32;
    const fontWeight = computed.fontWeight || '700';
    const font = fontWeight + ' ' + fontSize + 'px ' + POEM_FONT_FAMILY;
    const spacing = fontSize * 0.08;

    samplerCtx.font = font;
    const textWidth = samplerCtx.measureText(text).width;
    const padX = Math.ceil(fontSize * 0.28);
    const sampleWidth = Math.max(
      8,
      Math.ceil(Math.max(textWidth + spacing * text.length, rect.width) + padX * 2)
    );
    const sampleHeight = Math.ceil(fontSize * 1.5);

    // 修改 canvas 尺寸会清空画布并重置上下文，下面重新设定字体与对齐
    samplerCanvas.width = sampleWidth;
    samplerCanvas.height = sampleHeight;
    samplerCtx.font = font;
    samplerCtx.textAlign = 'center';
    samplerCtx.textBaseline = 'middle';
    samplerCtx.fillStyle = '#ffffff';
    if ('letterSpacing' in samplerCtx) {
      try {
        samplerCtx.letterSpacing = spacing.toFixed(2) + 'px';
      } catch (error) {
        // 个别浏览器只读该属性，忽略即可，文字仍会居中绘制
      }
    }
    samplerCtx.clearRect(0, 0, sampleWidth, sampleHeight);
    samplerCtx.fillText(text, sampleWidth / 2, sampleHeight / 2 + fontSize * 0.02);

    const pixels = samplerCtx.getImageData(0, 0, sampleWidth, sampleHeight).data;
    const step = width < 700 ? 1 : 2;
    const points = [];
    for (let y = 0; y < sampleHeight; y += step) {
      for (let x = 0; x < sampleWidth; x += step) {
        // 只取文字实体像素，越亮的地方越密
        if (pixels[(y * sampleWidth + x) * 4 + 3] > 100) points.push({ x, y });
      }
    }

    // Fisher–Yates 洗牌：雪花不是从左上角排着队飘过去的
    for (let i = points.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = points[i];
      points[i] = points[j];
      points[j] = tmp;
    }

    // 画布中心和 DOM 里最终定格的这一句完全对齐
    const originX = rect.left + rect.width / 2 - sampleWidth / 2;
    const originY = rect.top + rect.height / 2 - sampleHeight / 2;
    const targets = [];
    const limit = Math.min(points.length, snow.length);
    for (let i = 0; i < limit; i += 1) {
      targets.push({ x: originX + points[i].x, y: originY + points[i].y });
    }
    return targets;
  }

  /**
   * 让雪花粒子飞向第 index 句诗的采样点。
   * gentle = true 用于窗口缩放后的重新定位（不重置粒子的速度与跳动）。
   */
  function assignSnowTargets(index, gentle = false) {
    const targets = sampleLineTargets(index);
    snowLineIndex = index;

    for (let i = 0; i < snow.length; i += 1) {
      const particle = snow[i];
      if (i < targets.length) {
        particle.hasTarget = true;
        particle.tx = targets[i].x;
        particle.ty = targets[i].y;
        if (!gentle) {
          particle.bounceAt = 0;
          particle.bouncePower = 0;
          particle.vx *= 0.72;
          particle.vy *= 0.72;
        }
      } else {
        particle.hasTarget = false;
        particle.bounceAt = 0;
      }
    }
  }

  /**
   * 整句成形后，让每颗雪花依次向上小小一跃，又被目标点的弹簧拉回来。
   * 不同列略微错开，看上去就像文字自己在“跳动”。
   */
  function bounceSnow(nowSeconds) {
    const halfSpan = Math.max(1, width * 0.3);
    for (const particle of snow) {
      if (!particle.hasTarget) continue;
      const columnDelay = Math.min(0.13, (Math.abs(particle.tx - width / 2) / halfSpan) * 0.12);
      particle.bounceAt = nowSeconds + columnDelay + Math.random() * 0.07;
      particle.bouncePower = 68 + Math.random() * 102;
    }
  }

  /** 一句诗定格到 DOM 之后，释放雪花：让它们向四周轻轻散开，继续飘雪。 */
  function dissolveSnow() {
    snowLineIndex = -1;
    for (const particle of snow) {
      if (!particle.hasTarget) continue;
      particle.hasTarget = false;
      particle.bounceAt = 0;
      const side = particle.tx >= width / 2 ? 1 : -1;
      particle.vx += side * (18 + Math.random() * 68) + (Math.random() - 0.5) * 52;
      particle.vy -= 16 + Math.random() * 46;
    }
  }

  function updateSnow(dt, time) {
    for (const particle of snow) {
      if (particle.hasTarget) {
        // 指向目标点的弹性力 + 阻力，形成轻微回弹的聚拢
        particle.vx += (particle.tx - particle.x) * particle.stiffness * dt;
        particle.vy += (particle.ty - particle.y) * particle.stiffness * dt;
        const damp = Math.exp(-particle.damping * dt);
        particle.vx *= damp;
        particle.vy *= damp;

        // 一点风中的细小扰动，让雪字边缘像真的雪一样闪着、活着
        particle.vx += Math.sin(time * 1.7 + particle.phase) * particle.wobble * dt;
        particle.vy += Math.cos(time * 1.4 + particle.phase) * particle.wobble * 0.8 * dt;

        if (particle.bounceAt > 0 && time >= particle.bounceAt) {
          particle.vy -= particle.bouncePower;
          particle.vx += (Math.random() - 0.5) * 36;
          particle.bounceAt = 0;
        }

        const speedLimit = 1850;
        if (particle.vx > speedLimit) particle.vx = speedLimit;
        else if (particle.vx < -speedLimit) particle.vx = -speedLimit;
        if (particle.vy > speedLimit) particle.vy = speedLimit;
        else if (particle.vy < -speedLimit) particle.vy = -speedLimit;

        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
      } else {
        // 没有目标时就是普通的飘雪：慢慢落、左右轻摆，落出屏幕后从顶部回来
        const ease = 1 - Math.exp(-particle.relax * dt);
        const driftX = Math.sin(time * 0.45 + particle.phase) * 9 + particle.wind;
        particle.vx += (driftX - particle.vx) * ease;
        particle.vy += (particle.fallSpeed - particle.vy) * ease;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;

        if (particle.y > height + 26) {
          particle.y = -26;
          particle.x = Math.random() * width;
        }
        if (particle.x < -26) particle.x = width + 26;
        else if (particle.x > width + 26) particle.x = -26;
      }
    }
  }

  function drawSnow(time) {
    if (!dotSprite || !flakeSprite) return;
    drawCtx.save();
    drawCtx.globalCompositeOperation = 'lighter';
    for (const particle of snow) {
      const twinkle = 0.78 + 0.22 * Math.sin(time * particle.twinkle + particle.phase);
      let alpha = particle.baseAlpha * twinkle;
      // 空闲的飘雪更淡一些，把亮度让给正在成形的文字
      if (!particle.hasTarget) alpha *= 0.5;
      if (alpha <= 0.015) continue;

      const sprite = particle.flake ? flakeSprite : dotSprite;
      const size = particle.flake ? particle.r * 3.1 : particle.r * 5.1;
      drawCtx.globalAlpha = Math.min(1, alpha);
      drawCtx.drawImage(sprite, particle.x - size / 2, particle.y - size / 2, size, size);
    }
    drawCtx.restore();
    drawCtx.globalAlpha = 1;
  }

  // ============================================================
  // 7. 主动画循环
  // ============================================================

  function initSky() {
    if (!dotSprite || !flakeSprite) createSnowSprites();
    resizeCanvas();
    if (skyRunning) return;
    skyRunning = true;
    lastFrame = performance.now();
    window.requestAnimationFrame(frame);
  }

  function frame(now) {
    if (!skyRunning) return;
    window.requestAnimationFrame(frame);

    // 视频全屏播放时暂停画布绘制，省下一点显卡；声音与画面都留给 two.mp4
    if (state.phase === 'video') {
      lastFrame = now;
      return;
    }

    const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    const time = now / 1000;

    ctx.clearRect(0, 0, width, height);
    drawStars(time);
    updateMeteors(dt);
    drawMeteors(time);
    updateSnow(dt, time);
    drawSnow(time);
  }

  // ============================================================
  // 8. 七句诗的时间线 + 爱心里的最终告白
  // ============================================================

  const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

  /** 让第 index 句在它最终的位置上“蹦”出来，并保持可见。 */
  function revealPoemLine(index) {
    const lineEl = poemLines[index];
    lineEl.classList.remove('is-visible');
    void lineEl.offsetWidth; // 强制重排以重启跳动动画
    lineEl.classList.add('is-visible');
  }

  async function runTimeline() {
    await wait(TIMING.intro);

    for (let i = 0; i < LINES.length; i += 1) {
      state.phase = 'poem';
      if (srStatus) srStatus.textContent = LINES[i];

      // ① 白色雪花粒子聚合成第 i 句
      assignSnowTargets(i);
      await wait(TIMING.form);

      // ② 已经成形的雪花文字轻轻跳动一下
      bounceSnow(performance.now() / 1000);
      await wait(TIMING.particleBounce);

      // ③ 定格成会发光的雪字，粒子散开去做下一句的雪；逐句累积成完整的诗
      revealPoemLine(i);
      dissolveSnow();
      await wait(TIMING.lineHold);
    }

    // 七句都出现后，稍等心跳两拍，再让爱心中央的告白浮现
    await wait(TIMING.finalGap);
    finalMessage.classList.add('is-visible');
    if (srStatus) srStatus.textContent = FINAL_WORD;

    await wait(TIMING.finalReveal);
    if (state.phase === 'poem') {
      state.phase = 'final';
      stage.classList.add('is-final');
      stage.style.cursor = 'pointer';
    }
  }

  // ============================================================
  // 9. 动画结束后的点击 → 播放 two.mp4
  // ============================================================

  /**
   * 视频播放失败时，先判断是不是浏览器不支持 HEVC 原片：
   * 若是，就自动切换到同目录的 H.264 兼容版再试一次；真的无可播放才提示。
   * token 用来忽略切换片源时旧请求迟到的错误，避免重复提示。
   */
  function failVideo(error, token) {
    if (state.phase !== 'video' || token !== state.videoAttempt) return;

    const notSupported =
      (error && error.name === 'NotSupportedError') ||
      (video.error && video.error.code === 4);
    if (notSupported && !state.videoFallbackActive && useVideoFallback()) {
      const retryToken = (state.videoAttempt += 1);
      try {
        const retry = video.play();
        if (retry && typeof retry.catch === 'function') {
          retry.catch((retryError) => {
            // 切片源后如果已不再算用户手势而被拦自动播放，就静音再试；
            // 视频自带 controls，观众可以随时点开声音。
            if (retryError && retryError.name === 'NotAllowedError' && !video.muted) {
              video.muted = true;
              const mutedRetry = video.play();
              if (mutedRetry && typeof mutedRetry.catch === 'function') {
                mutedRetry.catch((mutedError) => failVideo(mutedError, retryToken));
              }
            } else {
              failVideo(retryError, retryToken);
            }
          });
        }
        return;
      } catch (retryError) {
        error = retryError;
      }
    }

    console.warn('two.mp4 播放失败：', error);
    showNotice('two.mp4 播放失败，请确认视频文件还在 profone 文件夹里。', 5600);
    restoreFinalScene();
  }

  /** 视频结束 / 失败后，回到“流星雨 + 爱心”的循环画面，可以再次点击重播。 */
  function restoreFinalScene() {
    if (state.phase !== 'video') return;
    state.phase = 'final';
    stage.classList.remove('is-playing-video');
    stage.classList.add('is-final');
    videoLayer.classList.remove('is-visible');
    videoLayer.setAttribute('aria-hidden', 'true');
    playBgm();
  }

  /** 播放 profone/two.mp4；必须在“点击”的用户手势里调用，浏览器才允许带声音自动开播。 */
  function playVideo() {
    if (state.phase !== 'final') return;
    state.phase = 'video';
    state.bgmNotified = true; // 进入视频后不再弹背景音乐的提示，避免挡画面
    stage.classList.remove('is-final');
    stage.classList.add('is-playing-video');
    videoLayer.classList.add('is-visible');
    videoLayer.setAttribute('aria-hidden', 'false');

    pauseBgm(); // 背景音乐让位给视频原声
    try {
      video.currentTime = 0;
    } catch (error) {
      // 某些浏览器在 metadata 还没加载完时不能设置 currentTime，忽略即可
    }
    video.muted = false;
    video.volume = 1;
    state.videoAttempt += 1;
    const token = state.videoAttempt;

    try {
      const result = video.play();
      if (result && typeof result.catch === 'function') {
        result.catch((error) => failVideo(error, token));
      }
    } catch (error) {
      failVideo(error, token);
    }
  }

  function handleStagePointerDown(event) {
    if (state.phase !== 'final') return;
    // 鼠标只响应左键；触摸 / 触控笔的 pointerdown 同样有效
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    playVideo();
  }

  function handleKeyDown(event) {
    if (state.phase !== 'final') return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      playVideo();
    }
  }

  // ============================================================
  // 10. 绑定事件并启动初始状态
  // ============================================================

  btnAgree.addEventListener('click', startExperience);
  btnDecline.addEventListener('click', handleDecline);
  stage.addEventListener('pointerdown', handleStagePointerDown);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', scheduleResize);
  document.addEventListener('fullscreenchange', scheduleResize);

  setupMedia();
  createSnowSprites();
  btnAgree.focus({ preventScroll: true });
})();
