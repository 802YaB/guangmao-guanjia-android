/* 光猫管家 frontend - shared by PC client & Android APP */
(function () {
  'use strict';

  // ---------- config ----------
  var CFG_KEY = 'gmgj_cfg_v1';
  var cfg = { lan: 'http://192.168.1.1:18899', wan: '', token: '', mode: 'lan' };
  try {
    var saved = JSON.parse(localStorage.getItem(CFG_KEY) || '{}');
    for (var k in saved) cfg[k] = saved[k];
  } catch (e) { }

  function saveCfg() { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); }

  function apiBase() { return cfg.mode === 'wan' && cfg.wan ? cfg.wan : cfg.lan; }

  function setConn(state, text) {
    var el = document.getElementById('conn-state');
    var cls = state === 'ok' ? 'green' : (state === 'bad' ? 'red' : 'gray');
    el.innerHTML = '<span class="dot ' + cls + '"></span>' + text;
    document.getElementById('host-chip').textContent = apiBase() || '-';
  }

  // ---------- transport: fetch first, native bridge fallback ----------
  function callApi(params, cb) {
    var qs = [];
    params.forEach(function (p) { qs.push(p.k + '=' + p.v); });
    var url = apiBase() + '/cgi-bin/api?t=' + encodeURIComponent(cfg.token) + '&' + qs.join('&');
    if (window.fetch) {
      fetch(url, { method: 'GET' }).then(function (r) { return r.text(); }).then(function (t) { cb(t); })
        .catch(function () { bridgeGet(url, cb); });
    } else {
      bridgeGet(url, cb);
    }
  }
  function postApi(params, body, cb) {
    var qs = [];
    params.forEach(function (p) { qs.push(p.k + '=' + p.v); });
    var url = apiBase() + '/cgi-bin/api?t=' + encodeURIComponent(cfg.token) + '&' + qs.join('&');
    fetch(url, { method: 'POST', body: body }).then(function (r) { return r.text(); }).then(function (t) { cb(t); })
      .catch(function () { bridgePost(url, body, cb); });
  }
  function bridgeGet(url, cb) {
    if (window.GmBridge && window.GmBridge.httpGet) { window.GmBridge.httpGet(url, 'gmgj_cb'); return; }
    if (window.pywebview && window.pywebview.api && window.pywebview.api.http_get) {
      window.pywebview.api.http_get(url).then(cb);
      return;
    }
    cb('ERR 网络请求失败：无可用通道');
  }
  function bridgePost(url, body, cb) {
    if (window.GmBridge && window.GmBridge.httpPost) { window.GmBridge.httpPost(url, body, 'gmgj_cb'); return; }
    cb('ERR 网络请求失败：无可用通道');
  }
  window.gmgj_cb = function (t) {
    if (window._gmgj_pending) { var f = window._gmgj_pending; window._gmgj_pending = null; f(t); }
  };

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) { s = s == null ? '' : String(s); return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function enc(s) { return s.split(' ').join('+'); }
  function fmtUptime(sec) {
    sec = parseInt(sec, 10) || 0;
    var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
    return (d ? d + '天' : '') + h + '小时' + m + '分';
  }
  function toast(msg) { var o = $('diag-out'); if (o && document.getElementById('view-diag').classList.contains('active')) o.textContent += '\n' + msg; }

  // parse ZTE DB table XML-ish output into {name, rows:[{key:val}]}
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

  // ---------- views ----------
  var TITLES = { overview: '总览', devices: '连接设备', plugins: '插件管理', network: '网络配置', remote: '远程接入', diag: '诊断工具', console: '控制台', settings: '设置' };
  var TABLES = ['AccessDev', 'WLANCfg', 'WlVirtApCfg', 'WLANAdvCfg', 'WlanAuth', 'LANHostConfigManagement', 'LanPrefixCfg', 'WANConnectionDevice', 'WANIPConnection', 'WANIPv6FirewallCfg', 'MQTTSrv', 'CloudServer', 'PortMapping', 'DevInfo', 'DevAuthInfo', 'Info'];

  function switchView(v) {
    document.querySelectorAll('.nav-item').forEach(function (n) { n.classList.toggle('active', n.dataset.view === v); });
    document.querySelectorAll('.view').forEach(function (s) { s.classList.toggle('active', s.id === 'view-' + v); });
    $('view-title').textContent = TITLES[v] || v;
    $('sidebar').classList.remove('open');
    if (v === 'overview') GM.reloadOverview();
    if (v === 'devices') GM.loadDevices();
    if (v === 'plugins') GM.loadPlugins();
    if (v === 'remote') GM.loadRemote();
    if (v === 'network') GM.initNetwork();
    if (v === 'settings') GM.fillSettings();
  }

  // ---------- actions ----------
  window.GM = {
    // --- overview ---
    reloadOverview: function () {
      callApi([{ k: 'act', v: 'hello' }], function (t) {
        if (t.indexOf('OK mrem') !== 0) { setConn('bad', '连接失败'); return; }
        setConn('ok', '已连接 · mrem');
        var kv = {};
        t.split('\n').forEach(function (l) {
          var i = l.indexOf('=');
          if (i > 0) kv[l.slice(0, i)] = l.slice(i + 1).replace(/\n.*/g, '');
        });
        var cpu = kv.cpuusage && kv.cpuusage.match(/average:\s*([\d.]+)%/);
        $('ov-cpu').textContent = cpu ? cpu[1] + '%' : '--';
        if (cpu) $('ov-cpu-bar').style.width = Math.min(100, parseFloat(cpu[1])) + '%';
        var mt = parseInt(kv.mem_total, 10), ma = parseInt(kv.mem_avail, 10);
        if (mt && ma) {
          $('ov-mem').textContent = (ma / 1024).toFixed(0) + ' MB 可用 / ' + (mt / 1024).toFixed(0) + ' MB';
          $('ov-mem-bar').style.width = (100 - ma / mt * 100).toFixed(0) + '%';
        }
        var tm = kv.temp && kv.temp.match(/temper value:\s*(-?\d+)/);
        $('ov-temp').textContent = tm ? tm[1] + ' °C' : '--';
        $('ov-uptime').textContent = fmtUptime(kv.uptime);
        $('ov-v4').textContent = kv.ppp0_v4 || '未拨号 / CGNAT';
        $('ov-v4-note').textContent = kv.ppp0_v4 ? 'PPPoE 拨号' : 'IPv4 走 CGNAT，远程用 IPv6';
        $('ov-v6').textContent = kv.ppp0_v6 || '--';
        GM._ppp0v6 = kv.ppp0_v6 || '';
        // 进程 top
        callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc('ps') }], function (p) {
          var lines = p.split('\n').filter(function (l) { return / \S/.test(l) && l.indexOf('COMMAND') === -1; });
          lines = lines.map(function (l) {
            var m = l.trim().match(/^(\d+)\s+(\S+)\s+(\d+)\s+(\d+)\s+\S+\s+<\d>\s+(.*)$/);
            return m ? { pid: m[1], vsz: +m[3], rss: +m[4], cmd: m[5] } : null;
          }).filter(Boolean).filter(function (x) { return x.rss > 0; })
            .sort(function (a, b) { return b.rss - a.rss; }).slice(0, 10);
          $('ov-procs').innerHTML = lines.map(function (x) {
            return 'PID ' + x.pid + '  RSS ' + (x.rss / 1024).toFixed(1) + 'MB  ' + esc(x.cmd.slice(0, 44));
          }).join('\n') || '（无）';
        });
      });
    },
    // --- devices ---
    loadDevices: function () {
      callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc('sendcmd 1 DB p AccessDev') }], function (t) {
        var db = parseDb(t);
        var tb = $('dev-table').querySelector('tbody');
        tb.innerHTML = '';
        if (!db) { $('dev-note').textContent = t.slice(0, 200); return; }
        db.rows.forEach(function (r) {
          var tr = document.createElement('tr');
          ['_no', 'Hostname', 'IPAddress', 'MACAddress', 'Interface', 'DevType', 'Active'].forEach(function (k) {
            var td = document.createElement('td'); td.textContent = r[k] || '-'; tr.appendChild(td);
          });
          tb.appendChild(tr);
        });
        $('dev-note').textContent = '共 ' + db.count + ' 台设备（字段名来自 AccessDev 表）';
      });
    },
    // --- plugins ---
    loadPlugins: function () {
      var PLUGS = [
        { n: 'cloudclient', d: '小兴智家云客户端（中兴）' },
        { n: 'cloudclocal', d: '小兴智家本地伴生（中兴）' },
        { n: 'mqttd', d: '小兴智家 MQTT 推送（中兴）' },
        { n: 'xrobotv3', d: '小翼管家插件（电信）' },
        { n: 'ctsgw_proxyd', d: '电信智慧家庭网关代理（小翼系）' },
        { n: 'gamespeederv3', d: '游戏加速插件（电信）' },
        { n: 'extccv3', d: '外置云插件（电信）' },
        { n: 'redictv3', d: '投屏/遥控插件（电信）' },
        { n: 'inter_conndv3', d: '互联连接插件（电信）' },
        { n: 'opmaintainv3', d: '运营商远程运维插件（建议保留）' }
      ];
      callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc('ps') }], function (p) {
        callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc('cat /opt/upt/apps/mrem/killlist.conf') }], function (kl) {
          var tb = $('plug-table').querySelector('tbody');
          tb.innerHTML = '';
          PLUGS.forEach(function (pl) {
            var running = p.indexOf(pl.n) !== -1;
            var watched = kl.split('\n').some(function (l) { return l.trim() === pl.n; });
            var tr = document.createElement('tr');
            tr.innerHTML = '<td><b>' + pl.n + '</b></td><td>' + pl.d + '</td>' +
              '<td>' + (running ? '<span class="dot red"></span>运行中' : '<span class="dot green"></span>已清理') + '</td>' +
              '<td>' + (watched ? '✅ 看守' : '—') + '</td>' +
              '<td><button class="btn sm ghost" onclick="GM.addKill(\'' + pl.n + '\')">加入看守</button> ' +
              '<button class="btn sm ghost" onclick="GM.rmKill(\'' + pl.n + '\')">解除看守</button> ' +
              '<button class="btn sm warn" onclick="GM.killPlug()">立即清理</button></td>';
            tb.appendChild(tr);
          });
          callApi([{ k: 'act', v: 'hello' }], function (h) {
            var mem = h.split('\n').filter(function (l) { return /mem_|cpuusage/.test(l); }).join('\n');
            $('plug-mem').textContent = mem || '';
          });
        });
      });
    },
    addKill: function (n) { callApi([{ k: 'act', v: 'addkill' }, { k: 'arg', v: n }], function (t) { toast(n + ' -> ' + t.trim()); GM.loadPlugins(); }); },
    rmKill: function (n) { callApi([{ k: 'act', v: 'rmkill' }, { k: 'arg', v: n }], function (t) { toast(n + ' -> ' + t.trim()); GM.loadPlugins(); }); },
    killPlug: function () { callApi([{ k: 'act', v: 'killplug' }], function (t) { alert(t.trim()); GM.reloadOverview(); }); },
    reboot: function () { if (confirm('确定重启光猫？断网约 2 分钟。')) callApi([{ k: 'act', v: 'reboot' }], function (t) { alert(t.trim()); }); },
    // --- network ---
    initNetwork: function () {
      var sel = $('tbl-select');
      if (!sel.options.length) {
        TABLES.forEach(function (n) { var o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o); });
      }
    },
    loadTable: function () {
      var name = $('tbl-select').value;
      callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc('sendcmd 1 DB p ' + name) }], function (t) {
        var db = parseDb(t);
        var v = $('tbl-view');
        if (!db) { v.textContent = t.slice(0, 1000); return; }
        var keys = Object.keys(db.rows[0] || {}).filter(function (k) { return k !== '_no'; });
        var html = '<table><thead><tr><th>#</th>' + keys.map(function (k) { return '<th>' + esc(k) + '</th>'; }).join('') + '</tr></thead><tbody>';
        db.rows.forEach(function (r) {
          html += '<tr><td>' + r._no + '</td>' + keys.map(function (k) {
            return '<td contenteditable="1" data-row="' + r._no + '" data-key="' + esc(k) + '">' + esc(r[k]) + '</td>';
          }).join('') + '</tr>';
        });
        html += '</tbody></table>';
        v.innerHTML = html;
        v._dbname = db.name;
      });
    },
    saveCell: function (td) {
      var name = $('tbl-view')._dbname;
      var row = td.dataset.row, key = td.dataset.key, val = td.textContent.trim();
      var cmd = 'sendcmd 1 DB set ' + name + ' ' + row + ' ' + key + ' ' + val;
      callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc(cmd) }], function (t) { toast(cmd + '\n' + t.trim().slice(0, 300)); });
    },
    saveDb: function () {
      callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc('sendcmd 1 DB save') }], function (t) { toast('DB save:\n' + t.trim().slice(0, 300)); });
    },
    // --- remote ---
    loadRemote: function () {
      callApi([{ k: 'act', v: 'hello' }], function (t) {
        var v6 = (t.match(/ppp0_v6=(\S+)/) || [])[1] || '';
        var ex = (t.match(/expose8080=(\d)/) || [])[1] || '0';
        $('remote-info').textContent =
          '光猫 WAN IPv6 : ' + (v6 || '获取失败') + '\n' +
          'API 外网地址  : ' + (v6 ? 'http://[' + v6 + ']:18899' : '-') + '\n' +
          '8080 管理页   : ' + (ex === '1' ? '已对公网开放（不推荐）' : '未开放（推荐）') + '\n' +
          '端口放行      : 18899 (IPv6 WAN)';
        GM._ppp0v6 = v6;
        $('btn-8080').textContent = ex === '1' ? '关闭 8080 暴露' : '开放 8080（谨慎）';
      });
      callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc('cat /opt/upt/apps/mrem/ddns.conf') }], function (t) {
        $('ddns-provider').value = (t.match(/provider=(\S*)/) || [])[1] || 'dynv6';
        $('ddns-zone').value = (t.match(/zone=(\S*)/) || [])[1] || '';
        $('ddns-token').value = (t.match(/token=(\S*)/) || [])[1] || '';
        $('ddns-url').value = (t.match(/url=(\S*)/) || [])[1] || '';
      });
    },
    copyV6: function () {
      var u = GM._ppp0v6 ? 'http://[' + GM._ppp0v6 + ']:18899' : '';
      if (u && navigator.clipboard) navigator.clipboard.writeText(u);
      toast('已复制: ' + u);
    },
    toggle8080: function () {
      var on = $('btn-8080').textContent.indexOf('关闭') === -1;
      callApi([{ k: 'act', v: on ? 'expose8080_on' : 'expose8080_off' }], function (t) { toast(t.trim()); GM.loadRemote(); });
    },
    saveDdns: function () {
      var body = 'provider=' + $('ddns-provider').value + '\nzone=' + $('ddns-zone').value + '\ntoken=' + $('ddns-token').value + '\nurl=' + $('ddns-url').value + '\n';
      postApi([{ k: 'act', v: 'cfgpost' }, { k: 'arg', v: 'ddns.conf' }], body, function (t) { toast('保存: ' + t.trim()); });
    },
    ddnsNow: function () { callApi([{ k: 'act', v: 'ddns_now' }], function (t) { toast(t.trim() + '（详见 mrem 日志）'); }); },
    // --- diag ---
    runDiag: function (c) {
      $('diag-out').textContent = '执行: ' + c + ' …';
      callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc(c) }], function (t) { $('diag-out').textContent = t; });
    },
    // --- console ---
    runCmd: function () {
      var c = $('cmd-input').value.trim();
      if (!c) return;
      $('cmd-out').textContent += '\n$ ' + c + '\n';
      callApi([{ k: 'act', v: 'cmd' }, { k: 'cmd', v: enc(c) }], function (t) { $('cmd-out').textContent += t + '\n'; $('cmd-out').scrollTop = 1e9; });
    },
    // --- settings ---
    fillSettings: function () {
      $('set-lan').value = cfg.lan; $('set-wan').value = cfg.wan; $('set-token').value = cfg.token;
    },
    saveSettings: function () {
      cfg.lan = $('set-lan').value.trim();
      cfg.wan = $('set-wan').value.trim();
      cfg.token = $('set-token').value.trim();
      saveCfg();
      setConn('gray', '测试中…');
      callApi([{ k: 'act', v: 'hello' }], function (t) {
        var ok = t.indexOf('OK mrem') === 0;
        setConn(ok ? 'ok' : 'bad', ok ? '已连接 · mrem' : '连接失败');
        $('set-result').textContent = t.slice(0, 400);
      });
    },
    // --- PC local ops ---
    localDeploy: function () { GM._localCall('deploy_main'); },
    localDeploySub: function () { GM._localCall('deploy_sub'); },
    _localCall: function (op) {
      var o = $('local-out'); o.style.display = 'block'; o.textContent = '执行中: ' + op + ' …（约 1 分钟，勿关窗口）';
      fetch('/api/local/' + op, { method: 'POST' }).then(function (r) { return r.text(); }).then(function (t) { o.textContent = t; }).catch(function (e) { o.textContent = '失败: ' + e; });
    },
    exportDb: function () {
      var o = $('local-out'); o.style.display = 'block'; o.textContent = '全量导出中（445 张表，约 2 分钟）…';
      fetch('/api/local/export_db', { method: 'POST' }).then(function (r) { return r.text(); }).then(function (t) { o.textContent = t; }).catch(function (e) { o.textContent = '失败: ' + e; });
    }
  };

  // double-click cell edit → save
  document.addEventListener('dblclick', function (e) {
    if (e.target && e.target.dataset && e.target.dataset.key && e.target.parentElement.parentElement.parentElement.id === 'tbl-view') {
      var td = e.target;
      td.addEventListener('blur', function () { GM.saveCell(td); }, { once: true });
    }
  });

  // nav + topbar
  document.querySelectorAll('.nav-item').forEach(function (n) {
    n.addEventListener('click', function () { switchView(n.dataset.view); });
  });
  $('menu-btn').addEventListener('click', function () { $('sidebar').classList.toggle('open'); });
  $('refresh-btn').addEventListener('click', function () { GM.reloadOverview(); });

  // boot
  setConn('gray', '连接中…');
  switchView('overview');
  setInterval(function () { if (document.getElementById('view-overview').classList.contains('active')) GM.reloadOverview(); }, 15000);
})();
