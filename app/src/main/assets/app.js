/* call device API. dev: cfg.dev ('main'|'sub') — sub routed through master fwd
     master:  GET ?t=<token>&act=...
     sub:     POST ?t=<token>&act=fwd  -> "FID <id>"  -> poll GET ?t=<token>&act=fwdres&arg=<id> */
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