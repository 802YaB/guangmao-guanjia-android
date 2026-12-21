/* 光猫管家 v3 frontend logic (shared PC & Android) */
(function () {
  'use strict';

  var GM = window.GM = {};

  /* ================= config ================= */
  var CFG_KEY = 'gmgj_cfg_v2';
  var cfg = { lan: 'http://192.168.1.1:18899', wan: '', token: '', mode: 'lan', dev: 'main' };
  try {
    var saved = JSON.parse(localStorage.getItem(CFG_KEY) || '{}');
    for (var k in saved) cfg[k] = saved[k];
  } catch (e) { }
  function saveCfg() { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); }

  function apiBase() { return (cfg.mode === 'wan' && cfg.wan) ? cfg.wan : cfg.lan; }

  function setConn(state, text) {
    var cls = state === 'ok' ? 'green' : (state === 'bad' ? 'red' : 'gray');
    document.getElementById('conn-state').innerHTML = '<span class="dot ' + cls + '"></span>' + text;
    document.getElementById('host-chip').textContent = apiBase() + (cfg.dev === 'sub' ? ' · 从猫' : '');
  }

  /* ================= transport ================= */
  var fetchSeq = 0;
  function rawGet(url, cb) {
    var id = ++fetchSeq;
    var done = false;
    var finish = function (t) { if (!done) { done = true; cb(t); } };
    try {
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl.abort(); }, 25000) : null;
      fetch(url, { method: 'GET', signal: ctl ? ctl.signal : undefined }).then(function (r) {
        if (timer) clearTimeout(timer);
        return r.text();
      }).then(function (t) { finish(t); })
        .catch(function () {
          if (timer) clearTimeout(timer);
          bridgeGet(url, finish);
        });
    } catch (e) { bridgeGet(url, finish); }
  }
  function rawPost(url, body, cb) {
    try {
      fetch(url, { method: 'POST', body: body }).then(function (r) { return r.text(); }).then(cb)
        .catch(function () { bridgePost(url, body, cb); });
    } catch (e) { bridgePost(url, body, cb); }
  }
  function bridgeGet(url, cb) {
    if (window.GmBridge && window.GmBridge.httpGet) {
      window._gmgj_pending = cb;
      window.GmBridge.httpGet(url, 'gmgj_cb');
      return;
    }
    cb('ERR 网络请求失败：无可用通道');
  }
  function bridgePost(url, body, cb) {
    if (window.GmBridge && window.GmBridge.httpPost) {
      window._gmgj_pending = cb;
      window.GmBridge.httpPost(url, body, 'gmgj_cb');
      return;
    }
    cb('ERR 网络请求失败：无可用通道');
  }
  window.gmgj_cb = function (t) { if (window._gmgj_pending) { var f = window._gmgj_pending; window._gmgj_pending = null; f(t); } };

  /* call device API. dev: cfg.dev ('main'|'sub') — sub routed through master fwd
     main:  GET ?t=<token>&act=...
     sub:   POST ?t=<token>&act=fwd  -> "FID <id>"  -> poll GET ?t=<token>&act=fwdres&arg=<id> */
  function callApi(params, cb, dev) {
    dev = dev || cfg.dev;
    var qs = [];
    params.forEach(function (p) { qs.push(p.k + '=' + p.v); });
    if (dev === 'main') {
      rawGet(apiBase() + '/cgi-bin/api?t=' + encodeURIComponent(cfg.token) + '&' + qs.join('&'), cb);
    } else {
      rawPost(apiBase() + '/cgi-bin/api?t=' + encodeURIComponent(cfg.token) + '&act=fwd', 't=' + encodeURIComponent(cfg.token) + '&' + qs.join('&'), function (t) {
        var fid = (t.match(/^FID (\S+)/) || [])[1];
        if (!fid) { cb(t); return; }
        var tries = 0;
        (function pollRes() {
          tries++;
          callApi([{ k: 'act', v: 'fwdres' }, { k: 'arg', v: fid }], function (t2) {
            if (t2.indexOf('PENDING') === 0 && tries < 30) { setTimeout(pollRes, 1000); return; }
            cb(t2);
          }, 'main');
        })();
      });
    }
  }
  function callCmd(cmdStr, cb, dev) { callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc(cmdStr) }], cb, dev); }

  /* ================= helpers ================= */
  function $(id) { return document.getElementById(id); }
  function esc(s) { s = s == null ? '' : String(s); return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function enc(s) { return s.split(' ').join('+'); }
  function fmtBytes(b) {
    b = parseFloat(b) || 0;
    if (b > 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
    if (b > 1024) return (b / 1048576).toFixed(1) + ' MB';
    return (b / 1024).toFixed(0) + ' KB';
  }
  function fmtRate(mbps) {
    if (mbps >= 100) return mbps.toFixed(0);
    if (mbps >= 10) return mbps.toFixed(1);
    return mbps.toFixed(2);
  }
  function fmtUptime(sec) {
    sec = parseInt(sec, 10) || 0;
    var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
    return (d ? d + ' 天 ' : '') + h + ' 小时 ' + m + ' 分';
  }
  function parseDb(text) {
    var nameM = text.match(/<Tbl name="([^"]+)" RowCount="(\d+)"/);
    if (!nameM) return null;
    var rows = [];
    var rowRe = /<Row No="(\d+)">([\s\S]*?)<\/Row>/g, rm;
    while ((rm = rowRe.exec(text))) {
      var row = { _no: rm[1] };
      var dmRe = /<DM name="([^"]+)" val="([^"]*)"/g, dm;
      while ((dm = dmRe.exec(rm[2]))) row[dm[1]] = dm[2];
      rows.push(row);
    }
    return { name: nameM[1], count: nameM[2], rows: rows };
  }
  function parseKv(text) {
    var kv = {};
    var lastKey = null;
    text.split('\n').forEach(function (l) {
      l = l.replace(/\r/g, '');
      var i = l.indexOf('=');
      if (i > 0 && l.slice(0, i).indexOf(' ') === -1) {
        lastKey = l.slice(0, i);
        kv[lastKey] = l.slice(i + 1);
      } else if (lastKey && l.trim()) {
        kv[lastKey] += '\n' + l;
      }
    });
    return kv;
  }
  function toast(msg, type) {
    type = type || 'info';
    var box = document.createElement('div');
    box.className = 'toast ' + type;
    box.innerHTML = window.icon(type === 'ok' ? 'check' : type === 'err' ? 'alert' : 'zap', 16) + '<div class="t-msg">' + esc(msg) + '</div>';
    $('toasts').appendChild(box);
    setTimeout(function () { box.style.opacity = '0'; box.style.transition = 'opacity .3s'; setTimeout(function () { box.remove(); }, 320); }, 4200);
  }
  function confirmBox(title, msg, okText, cb) {
    $('cf-title').textContent = title;
    $('cf-msg').textContent = msg;
    $('cf-ok').textContent = okText || '确定';
    $('cf-mask').classList.add('open');
    GM._cfResolve = function (v) { $('cf-mask').classList.remove('open'); cb(v); };
    $('cf-ok').onclick = function () { GM._cfResolve(true); };
  }
  function copyText(t) {
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { toast('已复制', 'ok'); }, function () { toast('复制失败', 'err'); });
    else toast('该环境不支持剪贴板', 'err');
  }

  /* ================= views ================= */
  var TITLES = { overview: '运行总览', devices: '连接设备', plugins: '插件管理', network: '网络 / Wi-Fi', db: '数据库表', remote: '远程接入', diag: '诊断测速', logs: '日志', console: '控制台', settings: '设置' };

  function switchView(v) {
    document.querySelectorAll('.nav-item').forEach(function (n) { n.classList.toggle('active', n.dataset.view === v); });
    document.querySelectorAll('.view').forEach(function (s) { s.classList.toggle('active', s.id === 'view-' + v); });
    $('view-title').textContent = TITLES[v] || v;
    $('sidebar').classList.remove('open');
    if (v === 'overview') GM.reloadOverview();
    if (v === 'devices') GM.loadDevices();
    if (v === 'plugins') GM.loadPlugins();
    if (v === 'network') GM.loadWifi();
    if (v === 'remote') GM.loadRemote();
    if (v === 'logs') GM.loadLog();
    if (v === 'settings') GM.fillSettings();
  }

  /* ================= overview + chart ================= */
  var hist = { up: [], down: [] };
  var lastRx = null, lastTx = null, lastT = 0;

  GM.reloadOverview = function () {
    callApi([{ k: 'act', v: 'hello' }], function (t) {
      if (t.indexOf('OK mrem') !== 0) { setConn('bad', '连接失败'); return; }
      setConn('ok', cfg.dev === 'main' ? '已连接 · 主猫' : '已连接 · 从猫(转发)');
      var kv = parseKv(t);
      GM._kv = kv;
      var cpu = kv.cpuusage && kv.cpuusage.match(/average:\s*([\d.]+)%/);
      var cpv = cpu ? parseFloat(cpu[1]) : null;
      $('ov-cpu').innerHTML = cpv == null ? '--' : cpv.toFixed(1) + '<span class="unit">%</span>';
      if (cpv != null) { var b = $('ov-cpu-bar'); b.style.width = Math.min(100, cpv) + '%'; b.parentElement.classList.toggle('hot', cpv > 80); }
      $('ov-cpu-trend').textContent = cpu ? '[0] ' + (kv.cpuusage.match(/\[0\]Usage:\s*([\d.]+)%/) || ['', ''])[1] + '% · [1] ' + (kv.cpuusage.match(/\[1\]Usage:\s*([\d.]+)%/) || ['', ''])[1] + '%' : '';
      var mt = parseFloat(kv.mem_total), ma = parseFloat(kv.mem_avail);
      if (mt && ma) {
        $('ov-mem').innerHTML = (ma / 1024).toFixed(0) + '<span class="unit">MB 可用</span>';
        var mb2 = $('ov-mem-bar'); mb2.style.width = (100 - ma / mt * 100).toFixed(0) + '%';
        mb2.parentElement.classList.toggle('hot', (ma / mt) < 0.2);
        $('ov-mem-trend').textContent = '总 ' + (mt / 1024).toFixed(0) + ' MB · 已用 ' + ((mt - ma) / 1024).toFixed(0) + ' MB';
      }
      var tm = kv.temp_c ? [null, kv.temp_c] : (kv.temp && kv.temp.match(/temper value:\s*(-?\d+)/));
      $('ov-temp').innerHTML = tm && tm[1] !== undefined ? tm[1] + '<span class="unit">°C</span>' : '--';
      if (tm && tm[1] > 75) toast('CPU 温度偏高：' + tm[1] + '°C', 'err');
      $('ov-uptime').textContent = fmtUptime(kv.uptime);
      $('ov-load').textContent = 'load: ' + (kv.load || '--');
      $('ov-nat').textContent = kv.nat_count || '--';
      loadOpower();
      var up = $('ov-up'), down = $('ov-down');
      var rx = parseFloat(kv.ppp0_rx), tx = parseFloat(kv.ppp0_tx), now = Date.now();
      if (lastRx != null && rx >= lastRx && now - lastT > 800) {
        var dt = (now - lastT) / 1000;
        var dMbps = (rx - lastRx) * 8 / dt / 1e6, uMbps = (tx - lastTx) * 8 / dt / 1e6;
        down.innerHTML = fmtRate(dMbps) + '<span class="unit">Mbps</span>';
        up.innerHTML = fmtRate(uMbps) + '<span class="unit">Mbps</span>';
        hist.down.push(dMbps); hist.up.push(uMbps);
        while (hist.down.length > 60) { hist.down.shift(); hist.up.shift(); }
        drawChart();
        $('tp-down').innerHTML = window.icon('download', 13) + ' <b>' + fmtRate(dMbps) + '</b> Mbps';
        $('tp-up').innerHTML = window.icon('upload', 13) + ' <b>' + fmtRate(uMbps) + '</b> Mbps';
        GM._wanRates = { d: dMbps, u: uMbps };
      }
      lastRx = rx; lastTx = tx; lastT = now;
      $('wan-kv').innerHTML =
        '<div class="k">型号 / 版本</div><div class="v" id="wan-model">…</div>' +
        '<div class="k">WAN IPv4</div><div class="v">' + esc(kv.ppp0_v4 || '未拨号（CGNAT）') + '</div>' +
        '<div class="k">WAN IPv6</div><div class="v">' + esc(kv.ppp0_v6 || '获取失败') + '</div>' +
        '<div class="k">累计收发</div><div class="v">↓ ' + fmtBytes(kv.ppp0_rx) + ' · ↑ ' + fmtBytes(kv.ppp0_tx) + '</div>';
      if (cfg.dev === 'main' && !$('wan-model')._loaded) {
        $('wan-model')._loaded = true;
        callCmd('sendcmd 1 DB p DevInfo', function (dt) {
          var db = parseDb(dt);
          if (db && db.rows[0]) {
            var r = db.rows[0];
            $('wan-model').textContent = (r.ManuFacturer || 'ZTE') + ' ' + (r.ModelName || r.ProductClass || '') + ' · ' + (r.SoftwareVer || '');
          }
        });
      }
    });
  };
  GM.reloadDevicesMini = function () {
    callCmd('sendcmd 1 DB p AccessDev', function (t) {
      var db = parseDb(t);
      if (!db) return;
      /* 活跃设备墙（所见即此刻）：仅显示此刻在联网的设备 */
      var act = db.rows.filter(function (r) { return !/^0$/.test(r.Active || '1'); });
      $('h-devices').innerHTML = window.icon('router', 17) + ' 实时活跃设备 <span class="badge info">' + act.length + '</span>';
      var top = act.slice(0, 6);
      $('ov-devs').innerHTML = top.map(function (r) {
        return '<div class="k">' + esc((r.HostName || r.Hostname || r.IPAddress || '设备').slice(0, 22)) + '</div><div class="v">' + esc(r.IPAddress || '') + '</div>';
      }).join('') || '<div class="empty">当前没有活跃设备</div>';
      GM._devCount = db.count;
    });
  };
  GM.drawChart = drawChart;
  /* 光功率：5 分钟缓存，避免频繁跑 opticaltst */
  function fillOpower(t) {
    var m = (t || '').match(/optical\s+RXPower=(\d+)/i);
    if (m && parseInt(m[1], 10) > 0) {
      var mw = parseInt(m[1], 10) / 10000;
      var v = 10 * Math.log10(Math.max(mw, 1e-9));
      $('ov-opower').innerHTML = v.toFixed(2) + '<span class="unit">dBm</span>';
      $('ov-opower-sub').textContent = '接收功率（-8 ~ -27 正常）';
      if (v < -27) toast('接收光功率偏低：' + v.toFixed(2) + ' dBm，检查光纤', 'err');
    } else {
      $('ov-opower').textContent = '--';
      $('ov-opower-sub').textContent = '接收功率';
    }
  }
  function loadOpower(force) {
    var now = Date.now();
    if (!force && GM._opower && now - (GM._opowerAt || 0) < 300000) { fillOpower(GM._opower); return; }
    callCmd('opticaltst -getpara', function (t) {
      GM._opower = t; GM._opowerAt = Date.now();
      fillOpower(t);
    });
  }
  GM.loadOpower = loadOpower;
  function drawChart() {
    var c = $('chart');
    if (!c || !c.offsetParent) return;
    var w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    c.width = w * (window.devicePixelRatio || 1);
    c.height = h * (window.devicePixelRatio || 1);
    var g = c.getContext('2d');
    g.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1);
    g.clearRect(0, 0, w, h);
    var n = 60, W = w, H = h - 18, pad = 4;
    var d = hist.down.slice(-n), u = hist.up.slice(-n);
    var max = Math.max(1, Math.max.apply(null, d.concat(u)));
    max = Math.ceil(max / 5) * 5;
    g.strokeStyle = '#eef1f7'; g.fillStyle = '#9aa4b5'; g.font = '10px sans-serif';
    for (var gy = 0; gy <= 4; gy++) {
      var y = pad + (H - pad) * gy / 4;
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
      g.fillText((max * (4 - gy) / 4).toFixed(0), 2, y - 3);
    }
    function series(arr, color, fillTop) {
      if (arr.length < 2) return;
      g.beginPath();
      for (var i = 0; i < arr.length; i++) {
        var x = W - (arr.length - 1 - i) * (W / (n - 1));
        var yy = pad + (H - pad) * (1 - Math.min(1, arr[i] / max));
        i === 0 ? g.moveTo(x, yy) : g.lineTo(x, yy);
      }
      g.strokeStyle = color; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
      g.lineTo(W, H); g.lineTo(W - (arr.length - 1) * (W / (n - 1)), H); g.closePath();
      var grd = g.createLinearGradient(0, 0, 0, H);
      grd.addColorStop(0, fillTop); grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.fill();
    }
    series(d, '#0b5cff', 'rgba(11,92,255,.14)');
    series(u, '#12b76a', 'rgba(18,183,106,.12)');
  }
  window.addEventListener('resize', drawChart);

  /* ================= devices ================= */
  GM.loadDevices = function () {
    var head = '<th>#</th><th>主机名</th><th>IP</th><th>MAC</th><th>接口</th><th>类型</th><th>在线</th>';
    $('dev-head').innerHTML = head;
    $('dev-body').innerHTML = '<tr><td colspan="7"><div class="sk" style="width:50%"></div></td></tr>';
    callCmd('sendcmd 1 DB p AccessDev', function (t) {
      var db = parseDb(t);
      GM._devRows = db ? db.rows : [];
      GM.renderDev();
      $('dev-note').textContent = db ? ('共 ' + db.count + ' 台（AccessDev）。点击行查看详情。') : (/not find|sendcmd :|Usage|ERR/.test(t) ? '该固件不支持此查询（从猫精简固件无 AccessDev 表）' : t.slice(0, 160));
    });
    $('wc-head').innerHTML = '<th>接口</th><th>MAC</th><th>IP</th><th>设备</th><th>信号 RSSI</th><th>下行 kbps</th><th>频宽</th>';
    $('dh-head').innerHTML = '<th>MAC</th><th>IP</th><th>主机名</th><th>端口</th><th>租约到期</th>';
    callCmd('sendcmd 1 DB p WLANAD', function (t) {
      var db = parseDb(t);
      var b = $('wc-body'); b.innerHTML = '';
      if (db) db.rows.forEach(function (r) {
        b.innerHTML += '<tr><td>' + esc((r.WLANViewName || r.ViewName || '').replace('IGD.LD1.', '')) + '</td><td>' + esc(r.MACAddr) + '</td><td>' + esc(r.IPAddr) + '</td><td>' + esc(r.Devicedescriptions || '-') + '</td><td>' + esc(r.RSSI || '-') + ' dBm</td><td>' + esc(r.RXRate || '-') + '</td><td>' + esc(r.FrequencyWidth || '-') + '</td></tr>';
      });
      if (!db || !db.rows.length) b.innerHTML = '<tr><td colspan="7" class="empty">无 Wi-Fi 客户端</td></tr>';
    });
    callCmd('sendcmd 1 DB p DHCPSHostInfo', function (t) {
      var db = parseDb(t);
      var b = $('dh-body'); b.innerHTML = '';
      if (db) db.rows.forEach(function (r) {
        b.innerHTML += '<tr><td>' + esc(r.MacAddr) + '</td><td>' + esc(r.IpAddr) + '</td><td>' + esc(r.HostName || '-') + '</td><td>' + esc(r.PhyPort || '-') + '</td><td>' + esc(r.ExpiredTime || '-') + '</td></tr>';
      });
      if (!db || !db.rows.length) b.innerHTML = '<tr><td colspan="5" class="empty">无租约记录</td></tr>';
    });
  };
  GM.renderDev = function () {
    var q = ($('dev-search').value || '').toLowerCase();
    var b = $('dev-body');
    b.innerHTML = '';
    (GM._devRows || []).filter(function (r) {
      return !q || ((r.HostName || '') + (r.Hostname || '') + (r.IPAddress || '') + (r.MACAddress || '')).toLowerCase().indexOf(q) !== -1;
    }).forEach(function (r) {
      var tr = document.createElement('tr');
      tr.className = 'clickable';
      tr.innerHTML = '<td>' + esc(r._no) + '</td><td><b>' + esc(r.HostName || r.Hostname || '-') + '</b></td><td>' + esc(r.IPAddress || '-') + '</td><td>' + esc(r.MACAddress || '-') + '</td><td>' + esc(r.InterfaceType || '-') + '</td><td>' + esc(r.Type || '-') + '</td><td><span class="badge ' + (/^0$/.test(r.Active || '1') ? 'gray' : 'ok') + '">' + (/^0$/.test(r.Active || '1') ? '离线' : '在线') + '</span></td>';
      tr.onclick = function () { GM.openDevDrawer(r); };
      b.appendChild(tr);
    });
    if (!b.children.length) b.innerHTML = '<tr><td colspan="7" class="empty">没有匹配的设备</td></tr>';
  };
  GM.devFilter = GM.renderDev;
  GM.openDevDrawer = function (r) {
    $('drawer-title').textContent = r.Hostname || r.IPAddress || '设备详情';
    $('drawer-body').innerHTML = '<div class="kv">' +
      Object.keys(r).filter(function (k) { return k !== '_no'; }).map(function (k) {
        return '<div class="k">' + esc(k) + '</div><div class="v">' + esc(r[k]) + '</div>';
      }).join('') + '</div>' +
      '<div class="btn-row" style="margin-top:14px"><button class="btn ghost sm" onclick="GM.copyText(\'' + esc(r.MACAddress || '') + '\')">复制 MAC</button><button class="btn ghost sm" onclick="GM.copyText(\'' + esc(r.IPAddress || '') + '\')">复制 IP</button></div>';
    $('drawer').classList.add('open');
    $('drawer-mask').classList.add('open');
  };
  GM.closeDrawer = function () { $('drawer').classList.remove('open'); $('drawer-mask').classList.remove('open'); };
  GM.copyText = copyText;

  /* ================= plugins ================= */
  var PLUGS = [
    { n: 'cloudclient', d: '小兴智家云客户端', tag: '中兴' },
    { n: 'cloudclocal', d: '小兴智家本地伴生', tag: '中兴' },
    { n: 'mqttd', d: '小兴智家 MQTT 推送', tag: '中兴' },
    { n: 'xrobotv3', d: '小翼管家插件', tag: '电信' },
    { n: 'ctsgw_proxyd', d: '智慧家庭网关代理', tag: '电信' },
    { n: 'gamespeederv3', d: '游戏加速插件', tag: '电信' },
    { n: 'extccv3', d: '外置云插件', tag: '电信' },
    { n: 'redictv3', d: '投屏/遥控插件', tag: '电信' },
    { n: 'inter_conndv3', d: '互联连接插件', tag: '电信' },
    { n: 'opmaintainv3', d: '远程运维（建议保留）', tag: '运维' }
  ];
  GM.loadPlugins = function () {
    $('plug-body').innerHTML = '<tr><td colspan="6"><div class="sk" style="width:50%"></div></td></tr>';
    callCmd('ps', function (p) {
      callCmd('cat /opt/upt/apps/mrem/killlist.conf', function (kl) {
        var b = $('plug-body');
        b.innerHTML = '';
        var klTrim = (kl || '').trim();
        var paused = !klTrim || /^(ERR|cat:)/.test(klTrim) || /No such|can't open/.test(klTrim);
        $('plug-paused').style.display = paused ? 'block' : 'none';
        PLUGS.forEach(function (pl) {
          var running = p.indexOf(pl.n) !== -1;
          var watched = kl.split('\n').some(function (l) { return l.trim() === pl.n; });
          b.innerHTML += '<tr><td><b>' + pl.n + '</b></td><td><span class="badge ' + (pl.tag === '中兴' ? 'info' : pl.tag === '运维' ? 'gray' : 'warn') + '">' + pl.tag + '</span></td><td>' + pl.d + '</td>' +
            '<td>' + (running ? '<span class="dot red"></span>运行中' : '<span class="dot green"></span>已清理') + '</td>' +
            '<td>' + (watched ? '<span class="badge ok">看守中</span>' : '<span class="badge gray">未看守</span>') + '</td>' +
            '<td><button class="btn sm ghost" onclick="GM.addKill(\'' + pl.n + '\')">看守</button> <button class="btn sm ghost" onclick="GM.rmKill(\'' + pl.n + '\')">解除</button> <button class="btn sm ghost" onclick="GM.plugOff(\'' + pl.n + '\')">禁自启</button></td></tr>';
        });
        callApi([{ k: 'act', v: 'hello' }], function (h) {
          var kv = parseKv(h);
          $('plug-mem').innerHTML =
            '<div class="k">内存可用</div><div class="v">' + ((parseFloat(kv.mem_avail) || 0) / 1024).toFixed(0) + ' MB / ' + ((parseFloat(kv.mem_total) || 0) / 1024).toFixed(0) + ' MB</div>' +
            '<div class="k">CPU 均值</div><div class="v">' + ((kv.cpuusage || '').match(/average:\s*([\d.]+)%/) || ['', '-'])[1] + ' %</div>' +
            '<div class="k">看守数量</div><div class="v">' + (kv.plug_n || '-') + ' 个进程</div>';
        });
      });
    });
  };
  GM.addKill = function (n) { callApi([{ k: 'act', v: 'addkill' }, { k: 'arg', v: n }], function (t) { toast(n + '：' + t.trim() + '（看守已恢复运行）', 'ok'); GM.loadPlugins(); }); };
  GM.rmKill = function (n) { callApi([{ k: 'act', v: 'rmkill' }, { k: 'arg', v: n }], function (t) { toast(n + '：' + t.trim(), 'ok'); GM.loadPlugins(); }); };
  GM.plugOff = function (n) {
    confirmBox('禁止自启', '将把插件 ' + n + ' 的程序目录改名禁用（可恢复）。插件进程由看守进程负责清理。继续？', '禁用', function (ok) {
      if (!ok) return;
      callApi([{ k: 'act', v: 'plug_off' }, { k: 'arg', v: n }], function (t) { toast(n + '：' + t.trim(), 'ok'); });
    });
  };
  GM.plugOn = function (n) { callApi([{ k: 'act', v: 'plug_on' }, { k: 'arg', v: n }], function (t) { toast(n + '：' + t.trim(), 'ok'); }); };
  GM.killPlug = function () { callApi([{ k: 'act', v: 'killplug' }], function (t) { toast(t.trim(), 'ok'); GM.reloadOverview(); }); };
  GM.reboot = function () {
    confirmBox('重启光猫', '重启期间全屋断网约 2 分钟，远程模块随开机自动拉起。确定继续？', '重启', function (ok) {
      if (ok) callApi([{ k: 'act', v: 'reboot' }], function (t) { toast(t.trim(), 'ok'); });
    });
  };

  /* ================= wifi ================= */
  GM.loadWifi = function () {
    $('wifi-base').innerHTML = '<div class="sk" style="width:40%"></div>';
    $('wifi-vaps').innerHTML = '<div class="sk" style="width:40%"></div>';
    var datas = {};
    var need = 3, got = 0;
    function done() {
      got++;
      if (got < need) return;
      GM._wifi = datas;
      GM.renderWifi();
    }
    callCmd('sendcmd 1 DB p WLANBase', function (t) { datas.base = parseDb(t); done(); });
    callCmd('sendcmd 1 DB p WLANCfg', function (t) { datas.vap = parseDb(t); done(); });
    callCmd('sendcmd 1 DB p WLANPSK', function (t) { datas.psk = parseDb(t); done(); });
  };
  GM.renderWifi = function () {
    var datas = GM._wifi || {};
    var baseBox = $('wifi-base'), vapBox = $('wifi-vaps');
    baseBox.innerHTML = '';
    vapBox.innerHTML = '';
    (datas.base ? datas.base.rows : []).forEach(function (r) {
      var band = (r.Band || '').indexOf('5') === 0 ? '5G' : '2.4G';
      baseBox.innerHTML += '<div class="wifi-card"><div class="wc-head">' + window.icon('wifi', 17) + '<b>射频 ' + (r.ViewName || '').slice(-1) + ' · ' + band + '</b><span class="badge ' + (/1/.test(r.RadioStatus || '1') ? 'ok' : 'gray') + '">' + (/1/.test(r.RadioStatus || '1') ? '工作' : '关闭') + '</span></div>' +
        '<div class="wc-grid">' +
        '<span>信道</span><input class="input" id="wb-c-' + r._no + '" value="' + esc(r.Channel) + '">' +
        '<span>自动信道</span><button class="sw ' + (/1/.test(r.AutoChannelEnabled || '0') ? 'on' : '') + '" onclick="this.classList.toggle(\'on\')" id="wb-a-' + r._no + '"></button>' +
        '<span>发射功率 %</span><input class="input" id="wb-p-' + r._no + '" value="' + esc(r.TxPower) + '">' +
        '<span>频宽</span><input class="input" id="wb-w-' + r._no + '" value="' + esc(r.BandWidth) + '">' +
        '</div><div class="wc-actions"><button class="btn sm" onclick="GM.applyBase(\'' + r._no + '\')">应用</button></div></div>';
    });
    if (!datas.base || !datas.base.rows.length) baseBox.innerHTML = '<div class="empty">WLANBase 读取失败</div>';
    (datas.vap ? datas.vap.rows : []).forEach(function (r) {
      var psk = (datas.psk && datas.psk.rows[r._no]) ? datas.psk.rows[r._no].PreSharedKey : '';
      if (psk === '******') psk = (datas.psk.rows[r._no].KeyPassphrase) || '';
      vapBox.innerHTML += '<div class="wifi-card"><div class="wc-head">' + window.icon('wifi', 16) + '<b>' + esc((r.ViewName || '').replace('IGD.LD1.', '')) + ' · ' + esc(r.ESSID || '-') + '</b><button class="sw ' + (/1/.test(r.Enable || '0') ? 'on' : '') + '" onclick="this.classList.toggle(\'on\')" id="wv-e-' + r._no + '"></button></div>' +
        '<div class="wc-grid">' +
        '<span>SSID</span><input class="input" id="wv-s-' + r._no + '" value="' + esc(r.ESSID) + '">' +
        '<span>密码</span><input class="input" id="wv-k-' + r._no + '" value="' + esc(psk) + '" placeholder="WPA 密码">' +
        '</div><div class="wc-actions"><button class="btn sm" onclick="GM.applyVap(\'' + r._no + '\')">应用</button></div></div>';
    });
    if (!datas.vap || !datas.vap.rows.length) vapBox.innerHTML = '<div class="empty">WLANCfg 读取失败</div>';
  };
  GM.applyBase = function (no) {
    var r = GM._wifi.base.rows[no];
    var cmds = [];
    var ch = $('wb-c-' + no).value.trim(), au = $('wb-a-' + no).classList.contains('on') ? '1' : '0';
    var pw = $('wb-p-' + no).value.trim(), bw = $('wb-w-' + no).value.trim();
    if (ch !== r.Channel) cmds.push('sendcmd 1 DB set WLANBase ' + no + ' Channel ' + ch);
    if (au !== (r.AutoChannelEnabled || '0')) cmds.push('sendcmd 1 DB set WLANBase ' + no + ' AutoChannelEnabled ' + au);
    if (pw !== r.TxPower) cmds.push('sendcmd 1 DB set WLANBase ' + no + ' TxPower ' + pw);
    if (bw !== r.BandWidth) cmds.push('sendcmd 1 DB set WLANBase ' + no + ' BandWidth ' + bw);
    GM.runCmds(cmds);
  };
  GM.applyVap = function (no) {
    var r = GM._wifi.vap.rows[no];
    var p = GM._wifi.psk.rows[no];
    var cmds = [];
    var s = $('wv-s-' + no).value.trim(), e = $('wv-e-' + no).classList.contains('on') ? '1' : '0';
    var k = $('wv-k-' + no).value;
    if (s !== r.ESSID) cmds.push('sendcmd 1 DB set WLANCfg ' + no + ' ESSID ' + s);
    if (e !== (r.Enable || '0')) cmds.push('sendcmd 1 DB set WLANCfg ' + no + ' Enable ' + e);
    if (k && k !== p.PreSharedKey) cmds.push('sendcmd 1 DB set WLANPSK ' + no + ' PreSharedKey ' + k);
    GM.runCmds(cmds);
  };
  GM.runCmds = function (cmds) {
    if (!cmds.length) { toast('没有需要应用的修改', 'info'); return; }
    confirmBox('写入配置', '将执行 ' + cmds.length + ' 条命令：\n' + cmds.join('\n'), '写入', function (ok) {
      if (!ok) return;
      var i = 0;
      function next() {
        if (i >= cmds.length) { toast('全部写入完成。请在上方点"保存配置持久化"', 'ok'); return; }
        callCmd(cmds[i], function (t) { toast(cmds[i].slice(0, 60) + ' → ' + t.trim().slice(0, 80), 'info'); i++; next(); });
      }
      next();
    });
  };
  GM.saveDb = function () {
    callCmd('sendcmd 1 DB save', function (t) { toast('DB save → ' + t.trim().slice(0, 120), 'ok'); });
  };

  /* ================= db browser ================= */
  var TABLES = ['AccessDev', 'WLANBase', 'WLANCfg', 'WLANPSK', 'WLANAD', 'DHCPSHostInfo', 'LanPrefixCfg', 'WANConnectionDevice', 'WANIPConnection', 'MQTTSrv', 'CloudServer', 'DevInfo', 'DevAuthInfo', 'MacFilter', 'UPnPPortMap', 'Info'];
  GM.initNetwork = GM.initDb;
  GM.initDb = function () {
    var sel = $('tbl-select');
    if (!sel.options.length) {
      TABLES.forEach(function (n) { var o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o); });
    }
  };
  GM._tblData = null;
  GM.loadTable = function () {
    var name = $('tbl-select').value;
    $('tbl-view').innerHTML = '<div class="sk" style="width:40%"></div>';
    callCmd('sendcmd 1 DB p ' + name, function (t) {
      var db = parseDb(t);
      GM._tblData = db;
      GM._tblRaw = t;
      GM._tblName = name;
      GM.renderTable();
    });
  };
  GM.renderTable = function () {
    var db = GM._tblData;
    var v = $('tbl-view');
    if (!db) {
      var raw = GM._tblRaw || '';
      v.textContent = /not find|sendcmd :|Usage|ERR/.test(raw) ? '该固件不支持此表（从猫精简固件）或表名不存在' : '读取失败';
      return;
    }
    var q = ($('tbl-filter').value || '').toLowerCase();
    var keys = Object.keys(db.rows[0] || {}).filter(function (k) { return k !== '_no'; });
    var html = '<table><thead><tr><th>#</th>' + keys.map(function (k) { return '<th>' + esc(k) + '</th>'; }).join('') + '</tr></thead><tbody>';
    db.rows.forEach(function (r) {
      var rowTxt = JSON.stringify(r).toLowerCase();
      if (q && rowTxt.indexOf(q) === -1) return;
      html += '<tr>' + '<td>' + r._no + '</td>' + keys.map(function (k) {
        return '<td class="clickable" onclick="GM.editCell(' + r._no + ',\'' + esc(k) + '\')">' + esc(r[k]) + '</td>';
      }).join('') + '</tr>';
    });
    html += '</tbody></table>';
    v.innerHTML = html || '<div class="empty">无匹配行</div>';
  };
  GM.tblFilter = GM.renderTable;
  GM.editCell = function (row, key) {
    var db = GM._tblData;
    var r = db.rows.filter(function (x) { return x._no == row; })[0];
    $('ce-path').textContent = 'sendcmd 1 DB set ' + db.name + ' ' + row + ' ' + key + ' …';
    $('ce-value').value = r[key] || '';
    $('ce-mask').classList.add('open');
    GM._ceClose = function (val) {
      $('ce-mask').classList.remove('open');
      if (val === null || val === r[key]) return;
      var cmd = 'sendcmd 1 DB set ' + db.name + ' ' + row + ' ' + key + ' ' + val;
      callCmd(cmd, function (t) { toast(cmd.slice(0, 60) + ' → ' + t.trim().slice(0, 120), 'info'); GM.loadTable(); });
    };
  };

  /* ================= remote ================= */
  GM.loadRemote = function () {
    callApi([{ k: 'act', v: 'hello' }], function (t) {
      var kv = parseKv(t);
      var v6 = kv.ppp0_v6 || '';
      var ex = kv.expose8080 === '1';
      GM._ppp0v6 = v6;
      $('remote-info').innerHTML =
        '<div class="k">光猫 WAN IPv6</div><div class="v">' + esc(v6 || '获取失败') + '</div>' +
        '<div class="k">API 外网地址</div><div class="v">' + esc(v6 ? 'http://[' + v6 + ']:18899' : '-') + '</div>' +
        '<div class="k">8080 管理页</div><div class="v">' + (ex ? '<span class="badge bad">已对公网开放</span>' : '<span class="badge ok">未开放（推荐）</span>') + '</div>' +
        '<div class="k">端口放行</div><div class="v">18899 (IPv6 WAN · Token 鉴权)</div>';
      $('btn-8080').textContent = ex ? '关闭 8080 暴露' : '开放 8080（谨慎）';
    });
    callCmd('cat /opt/upt/apps/mrem/ddns.conf', function (t) {
      $('ddns-zone').value = (t.match(/zone=(\S*)/) || [])[1] || '';
      $('ddns-token').value = (t.match(/token=(\S*)/) || [])[1] || '';
      $('ddns-status').textContent = $('ddns-zone').value ? ('已配置：' + $('ddns-zone').value + '（光猫每 10 分钟自动上报）') : '尚未配置 DDNS';
    });
  };
  GM.copyV6 = function () {
    if (GM._ppp0v6) copyText('http://[' + GM._ppp0v6 + ']:18899');
    else toast('当前无 IPv6 地址', 'err');
  };
  GM.toggle8080 = function () {
    var on = $('btn-8080').textContent.indexOf('关闭') === -1;
    confirmBox(on ? '开放 8080 管理页' : '关闭 8080', on ? '这将把光猫完整管理页暴露到公网（有密码保护，但攻击面变大）。确定？' : '关闭后仅保留 18899 API。', on ? '开放' : '关闭', function (ok) {
      if (!ok) return;
      callApi([{ k: 'act', v: on ? 'expose8080_on' : 'expose8080_off' }], function (t) { toast(t.trim(), 'ok'); GM.loadRemote(); });
    });
  };
  GM.saveDdns = function () {
    var body = 'provider=dynv6\nzone=' + $('ddns-zone').value + '\ntoken=' + $('ddns-token').value + '\nurl=\n';
    rawPost(apiBase() + '/cgi-bin/api?t=' + encodeURIComponent(cfg.token) + '&act=cfgpost&arg=ddns.conf', body, function (t2) { toast('保存：' + t2.trim(), 'ok'); GM.loadRemote(); });
  };
  GM.ddnsNow = function () { callApi([{ k: 'act', v: 'ddns_now' }], function (t) { toast(t.trim() + '，结果见「日志」页 mrem 模块日志', 'ok'); }); };
  GM.openDynv6 = function () {
    var url = 'https://dynv6.com';
    if (window.GmBridge && window.GmBridge.openUrl) window.GmBridge.openUrl(url);
    else window.open(url, '_blank');
  };

  /* ================= diag ================= */
  var DIAGS = [
    ['ping 223.5.5.5', 'ping -c 3 223.5.5.5'],
    ['ping6 阿里', 'ping6 -c 3 240e:56:4000:8000::69'],
    ['光功率', 'opticaltst -getpara'],
    ['接口流量', 'ifconfig ppp0'],
    ['监听端口', 'netstat -lnt'],
    ['IPv6 防火墙', 'ip6tables -S'],
    ['内存详情', 'free'],
    ['路由表', 'route -n']
  ];
  GM.initDiag = function () {
    var box = $('diag-chips');
    if (box.children.length) return;
    DIAGS.forEach(function (d) {
      var b = document.createElement('button');
      b.className = 'btn ghost sm';
      b.textContent = d[0];
      b.onclick = function () {
        $('diag-out').textContent = '执行: ' + d[1] + ' …';
        callCmd(d[1], function (t) { $('diag-out').textContent = t; });
      };
      box.appendChild(b);
    });
  };
  GM.runSpeed = function () {
    $('speed-result').innerHTML = '<div class="speed-big"><span class="spin" style="border-color:#cfd6e2;border-top-color:var(--acc)"></span></div><div class="hint">正在从 360 CDN 下载 8 秒…</div>';
    $('speed-verdict').innerHTML = '';
    callApi([{ k: 'act', v: 'speedtest' }], function (t) {
      var kv = parseKv(t);
      if (kv.speed_mbps) {
        $('speed-result').innerHTML = '<div class="speed-big">' + kv.speed_mbps + '<span class="unit">Mbps 下载（8 秒均值）</span></div><div class="hint">原始速率 ' + (parseFloat(kv.speed_bps) / 1048576).toFixed(1) + ' MB/s · 参考宽带签约带宽判断是否达标</div>';
      } else {
        $('speed-result').innerHTML = '<div class="empty">测速失败：' + esc(t.slice(0, 120)) + '</div>';
      }
    });
  };
  GM.runSpeed2 = function () {
    $('speed-result').innerHTML = '<div class="speed-big"><span class="spin" style="border-color:#cfd6e2;border-top-color:var(--acc)"></span></div><div class="hint">8 线程并行下载 10 秒 + 单线程对照，共约 12 秒…</div>';
    $('speed-verdict').innerHTML = '';
    callApi([{ k: 'act', v: 'speedtest2' }], function (t) {
      var kv = parseKv(t);
      if (kv.multi_mbps !== undefined) {
        var multi = parseFloat(kv.multi_mbps) || 0, single = parseFloat(kv.single_mbps) || 0;
        var ratio = single > 0 ? multi / single : 0;
        var verdict, cls;
        if (single < 0.05) { verdict = '测速源响应异常，建议稍后重试'; cls = 'warn'; }
        else if (ratio < 2 && single < 5) { verdict = '单连接 ' + fmtRate(single) + ' Mbps，8 线程并行仅 ' + fmtRate(multi) + ' Mbps（' + ratio.toFixed(1) + ' 倍）—— 并行加速无效，疑似 CDN/运营商单 IP 限速'; cls = 'bad'; }
        else if (ratio < 2 && single >= 5) { verdict = '单连接即达到 ' + fmtRate(single) + ' Mbps 且并行无增益 —— 单连接已跑满线路，无需多线程'; cls = 'ok'; }
        else { verdict = '并发榨干良好：8 线程吞吐 ' + fmtRate(multi) + ' Mbps，较单连接（' + fmtRate(single) + ' Mbps）提升 ' + ratio.toFixed(1) + ' 倍 —— 单连接存在限速，多线程可吃满'; cls = 'ok'; }
        $('speed-result').innerHTML =
          '<div class="speed-duo">' +
          '<div class="duo-item"><div class="d-label">8 线程并行</div><div class="speed-big">' + fmtRate(multi) + '<span class="unit">Mbps</span></div><div class="d-sub">' + fmtBytes(kv.multi_bytes) + ' / 10 秒</div></div>' +
          '<div class="duo-item"><div class="d-label">单线程对照</div><div class="speed-big">' + fmtRate(single) + '<span class="unit">Mbps</span></div><div class="d-sub">' + fmtBytes(kv.single_bytes) + ' / 10 秒</div></div>' +
          '</div>';
        $('speed-verdict').innerHTML = '<div class="verdict ' + cls + '">' + verdict + '</div>';
      } else {
        $('speed-result').innerHTML = '<div class="empty">测速失败：' + esc(t.slice(0, 120)) + '</div>';
      }
    });
  };

  /* ================= logs ================= */
  GM.loadLog = function () {
    var src = $('log-seg').querySelector('.active').dataset.src;
    if (src === 'mrem') callCmd('cat /opt/upt/apps/mrem/mrem.log', function (t) { $('log-out').textContent = t || '（暂无日志）'; });
    else callCmd('logread', function (t) { $('log-out').textContent = t || '（暂无日志）'; });
  };

  /* ================= console ================= */
  GM.runCmd = function () {
    var c = $('cmd-input').value.trim();
    if (!c) return;
    $('cmd-out').textContent += '\n$ ' + c + '\n';
    callCmd(c, function (t) { $('cmd-out').textContent += t + '\n'; $('cmd-out').scrollTop = 1e9; });
  };

  /* ================= settings / onboarding ================= */
  GM.fillSettings = function () {
    $('set-lan').value = cfg.lan; $('set-wan').value = cfg.wan; $('set-token').value = cfg.token;
    document.querySelectorAll('#mode-seg button').forEach(function (b) { b.classList.toggle('active', b.dataset.mode === cfg.mode); });
    if (!window.fetch || window.GmBridge) $('pc-only-card').style.display = window.GmBridge ? 'none' : 'block';
  };
  GM.saveSettings = function () {
    cfg.lan = $('set-lan').value.trim();
    cfg.wan = $('set-wan').value.trim();
    cfg.token = $('set-token').value.trim();
    saveCfg();
    setConn('gray', '测试中…');
    callApi([{ k: 'act', v: 'hello' }], function (t) {
      var ok = t.indexOf('OK mrem') === 0;
      setConn(ok ? 'ok' : 'bad', ok ? '已连接' : '连接失败');
      $('set-result').textContent = ok ? '✓ 连接成功：' + t.split('\n').slice(0, 4).join(' | ') : '✗ ' + t.slice(0, 200);
      toast(ok ? '连接成功' : '连接失败', ok ? 'ok' : 'err');
    });
  };
  GM.obConnect = function () {
    cfg.token = $('ob-token').value.trim();
    cfg.lan = $('ob-addr').value.trim() || cfg.lan;
    saveCfg();
    $('ob-go').disabled = true;
    callApi([{ k: 'act', v: 'hello' }], function (t) {
      $('ob-go').disabled = false;
      if (t.indexOf('OK mrem') === 0) {
        $('ob-mask').classList.remove('open');
        setConn('ok', '已连接');
        toast('连接成功，欢迎使用光猫管家', 'ok');
        GM.reloadOverview();
      } else {
        $('ob-result').textContent = '✗ 连接失败：' + t.slice(0, 160);
      }
    });
  };
  GM.obSkip = function () { $('ob-mask').classList.remove('open'); };

  /* ================= PC local ops ================= */
  GM.localDeploy = function (which) {
    var o = $('local-out');
    o.style.display = 'block';
    o.textContent = '部署中（' + which + '）…约 1~2 分钟，请勿关闭窗口';
    fetch('/api/local/deploy_' + which, { method: 'POST' }).then(function (r) { return r.json(); }).then(function (j) {
      o.textContent = j.log || j.error || JSON.stringify(j);
      toast('部署完成', 'ok');
    }).catch(function (e) { o.textContent = '失败: ' + e; });
  };
  GM.exportDb = function () {
    var o = $('local-out');
    o.style.display = 'block';
    o.textContent = '全量 DB 导出中（445 张表）…';
    fetch('/api/local/export_db', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (j) {
      o.textContent = j.log || j.error || '完成';
    }).catch(function (e) { o.textContent = '失败: ' + e; });
  };

  /* ================= boot ================= */
  var NAV_ICONS = { overview: 'gauge', devices: 'router', plugins: 'plug', network: 'wifi', db: 'list', remote: 'cloud', diag: 'activity', logs: 'file', console: 'terminal', settings: 'settings' };
  function initIcons() {
    $('icon-brand').innerHTML = window.icon('router', 22);
    $('menu-btn').innerHTML = window.icon('list', 18);
    $('refresh-btn').innerHTML = window.icon('refresh', 16);
    document.querySelectorAll('.nav-item').forEach(function (n) {
      n.querySelector('.ni').innerHTML = window.icon(NAV_ICONS[n.dataset.view] || 'zap', 17);
    });
    $('l-cpu').innerHTML = window.icon('cpu', 14) + ' CPU 使用率';
    $('l-mem').innerHTML = window.icon('layers', 14) + ' 内存';
    $('l-temp').innerHTML = window.icon('thermo', 14) + ' CPU 温度';
    $('l-up').innerHTML = window.icon('upload', 14) + ' 上传速率';
    $('l-down').innerHTML = window.icon('download', 14) + ' 下载速率';
    $('l-uptime').innerHTML = window.icon('clock', 14) + ' 运行时长';
    $('l-nat').innerHTML = window.icon('zap', 14) + ' NAT 会话数';
    $('l-opower').innerHTML = window.icon('activity', 14) + ' 接收光功率';
    $('h-chart').innerHTML = window.icon('activity', 17) + ' 实时流量';
    $('h-wan').innerHTML = window.icon('globe', 17) + ' WAN / 设备信息';
    $('h-devices').innerHTML = window.icon('router', 17) + ' 连接设备';
    $('h-quick').innerHTML = window.icon('zap', 17) + ' 快捷操作';
    $('h-dev').innerHTML = window.icon('router', 17) + ' 有线 / 全部设备（AccessDev）';
    $('h-wificlients').innerHTML = window.icon('wifi', 17) + ' Wi-Fi 客户端（WLANAD）';
    $('h-dhcp').innerHTML = window.icon('list', 17) + ' DHCP 租约';
    $('h-plug').innerHTML = window.icon('plug', 17) + ' 插件 / 云服务进程';
    $('h-radio').innerHTML = window.icon('wifi', 17) + ' 射频设置（WLANBase）';
    $('h-vap').innerHTML = window.icon('wifi', 17) + ' 无线网络（WLANCfg / WLANPSK）';
    $('h-db').innerHTML = window.icon('list', 17) + ' 配置数据库表浏览器';
    $('h-remote').innerHTML = window.icon('cloud', 17) + ' 外网访问';
    $('h-ddns').innerHTML = window.icon('link', 17) + ' DDNS 动态域名';
    $('h-speed').innerHTML = window.icon('gauge', 17) + ' 宽带测速';
    $('h-diag').innerHTML = window.icon('activity', 17) + ' 网络诊断';
    $('h-logs').innerHTML = window.icon('file', 17) + ' 日志';
    $('h-console').innerHTML = window.icon('terminal', 17) + ' sendcmd 控制台';
    $('h-set').innerHTML = window.icon('settings', 17) + ' 连接设置';
    $('h-pconly').innerHTML = window.icon('server', 17) + ' PC 客户端专属';
    $('h-about').innerHTML = window.icon('shield', 17) + ' 关于';
    $('q-kill').innerHTML = window.icon('plug', 15);
    $('q-speed').innerHTML = window.icon('gauge', 15);
    $('q-refresh').innerHTML = window.icon('refresh', 15);
    $('q-reboot').innerHTML = window.icon('power', 15);
    $('r-copy').innerHTML = window.icon('copy', 15);
    $('d-speed').innerHTML = window.icon('gauge', 15);
    $('d-speed2').innerHTML = window.icon('activity', 15);
    $('ob-icon').innerHTML = window.icon('router', 20);
  }

  document.querySelectorAll('.nav-item').forEach(function (n) {
    n.addEventListener('click', function () { switchView(n.dataset.view); });
  });
  $('menu-btn').addEventListener('click', function () { $('sidebar').classList.toggle('open'); });
  $('refresh-btn').addEventListener('click', function () { GM.reloadOverview(); GM.reloadDevicesMini(); });
  document.querySelectorAll('#dev-switch button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('#dev-switch button').forEach(function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      cfg.dev = b.dataset.dev;
      saveCfg();
      setConn('gray', '切换中…');
      GM.reloadOverview();
    });
  });
  document.querySelectorAll('#mode-seg button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('#mode-seg button').forEach(function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      cfg.mode = b.dataset.mode;
      saveCfg();
    });
  });
  document.querySelectorAll('#log-seg button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('#log-seg button').forEach(function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      GM.loadLog();
    });
  });

  initIcons();
  GM.initDb();
  GM.initDiag();
  document.querySelectorAll('#dev-switch button').forEach(function (b) { b.classList.toggle('active', b.dataset.dev === cfg.dev); });
  setConn('gray', '连接中…');
  switchView('overview');
  GM.reloadDevicesMini();
  setInterval(function () {
    if (document.hidden) return;
    if (document.getElementById('view-overview').classList.contains('active')) GM.reloadOverview();
  }, 3000);
  setInterval(function () {
    if (document.hidden) return;
    if (document.getElementById('view-overview').classList.contains('active')) GM.reloadDevicesMini();
  }, 30000);
  if (!cfg.token) $('ob-mask').classList.add('open');

  /* PC: auto-fill token from local server config and connect silently */
  if (!window.GmBridge && location.port === '8477') {
    try {
      fetch('/api/local/config').then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.token) {
          cfg.token = j.token;
          if (j.lan) cfg.lan = j.lan;
          if (j.wan) cfg.wan = j.wan;
          saveCfg();
          $('ob-token').value = cfg.token;
          if (cfg.token) GM.obConnect();
        }
      }).catch(function () { });
    } catch (e) { }
  }
})();
