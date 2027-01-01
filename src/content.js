// 淘宝小工具 · 页面脚本
// 列表页：批量复制 + 筛选导出 CSV（跨页累积）
// 详情页：主图 / SKU 图 / 详情图 / 主图视频 打包下载
(function () {
  'use strict';
  if (window.top !== window.self) return;
  if (window.__tbtkLoaded) return;
  window.__tbtkLoaded = true;

  var VERSION = '1.3.0';
  try { VERSION = chrome.runtime.getManifest().version || VERSION; } catch (e) {}
  var HOST = location.hostname.toLowerCase();
  var STORE_KEY = 'tbtk_state_v1';

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

  function sendBg(msg) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage(msg, function (resp) {
          if (chrome.runtime.lastError) { resolve({ ok: false, error: chrome.runtime.lastError.message }); return; }
          resolve(resp || {});
        });
      } catch (e) { resolve({ ok: false, error: String(e) }); }
    });
  }

  // ============================== 模式判断 ==============================
  function detectMode() {
    if (/^item\.taobao\.com$/.test(HOST)) return 'detail';
    if (/^detail\.tmall\.com$/.test(HOST)) return 'detail';
    if (/(^|\.)(login|passport|sso|m|h5|i|world|www)\./.test(HOST)) return null;
    if (/(^|\.)taobao\.com$/.test(HOST) || /(^|\.)tmall\.com$/.test(HOST)) return 'list';
    return null;
  }
  var MODE = detectMode();
  if (!MODE) return;

  // ============================== 通用工具 ==============================
  function fmtTime(d) {
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }

  function fmtTimeS(d) {
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return fmtTime(d) + p(d.getSeconds());
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 继续走兜底 */ }
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'readonly');
      ta.style.cssText = 'position:fixed!important;left:-9999px!important;top:0!important;opacity:0!important;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  function downloadBlob(filename, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 1500);
  }

  function stopEv(ev) {
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
  }

  // ============================== Shadow DOM 容器 ==============================
  function createHost(width) {
    var old = document.getElementById('tbtk-host');
    if (old) old.remove();
    var host = document.createElement('div');
    host.id = 'tbtk-host';
    host.style.cssText = 'all:initial!important;position:fixed!important;top:92px!important;right:14px!important;width:' + width + 'px!important;z-index:2147483646!important;display:block!important;';
    var shadow = host.attachShadow({ mode: 'open' });
    (document.documentElement || document.body).appendChild(host);
    return { host: host, shadow: shadow };
  }

  var PANEL_CSS = [
    '*{box-sizing:border-box;}',
    '.wrap{font:12.5px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;color:#efe6cf;background:#111214;border-radius:12px;box-shadow:0 12px 34px rgba(0,0,0,.55),0 0 0 1px rgba(230,193,90,.38);overflow:hidden;width:100%;max-height:calc(100vh - 130px);display:flex;flex-direction:column;text-align:left;}',
    '.wrap.min .body,.wrap.min .foot{display:none;}',
    '.head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 12px;background:linear-gradient(135deg,#221e15 0%,#0b0b0d 100%);color:#f0c75e;border-bottom:1px solid rgba(230,193,90,.32);flex:0 0 auto;}',
    '.head .t{font-weight:800;font-size:13px;letter-spacing:1.2px;white-space:nowrap;color:#f3cd68;}',
    '.head .v{font-weight:400;font-size:10.5px;opacity:.95;color:#a8955f;margin-left:6px;letter-spacing:0;}',
    '.head button{all:unset;cursor:pointer;width:22px;height:22px;line-height:20px;text-align:center;border-radius:6px;background:rgba(230,193,90,.14);color:#f0c75e;font-size:14px;flex:0 0 auto;}',
    '.head button:hover{background:rgba(230,193,90,.28);}',
    '.body{padding:10px 12px 8px;overflow:auto;flex:1 1 auto;background:#111214;}',
    '.stats{font-size:12px;color:#d6cbaf;background:#1a1712;border:1px solid rgba(230,193,90,.26);border-radius:8px;padding:5px 8px;margin-bottom:8px;}',
    '.stats b{color:#f3cd68;}',
    '.tabs{display:flex;gap:6px;margin-bottom:8px;}',
    '.tab{all:unset;cursor:pointer;flex:1;text-align:center;padding:5px 0;border-radius:8px;background:#1a1a1e;color:#b3a98c;font-size:12.5px;border:1px solid rgba(230,193,90,.16);}',
    '.tab.on{background:#2b2414;color:#f5d77a;font-weight:700;border-color:rgba(230,193,90,.6);}',
    '.row{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0;}',
    '.btn{all:unset;cursor:pointer;padding:5px 10px;border-radius:8px;background:#1c1c20;color:#eadfc4;font-size:12.5px;white-space:nowrap;border:1px solid rgba(230,193,90,.26);}',
    '.btn:hover{background:#26262b;border-color:rgba(230,193,90,.55);}',
    '.btn.pri{background:linear-gradient(135deg,#f2cc69,#c99b2e);color:#141414;font-weight:700;border-color:#f0c75e;}',
    '.btn.pri:hover{filter:brightness(1.07);}',
    '.btn[disabled]{opacity:.45;cursor:not-allowed;}',
    'label.chk{display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-size:12.5px;color:#e6dcc2;}',
    '.field{margin:6px 0;}',
    '.field>label{display:block;font-size:11.5px;color:#a89c80;margin-bottom:3px;}',
    'input[type=text],input[type=number],input:not([type]),textarea,select{width:100%;border:1px solid rgba(230,193,90,.3);border-radius:6px;padding:4px 7px;font:inherit;color:#f2ead6;background:#17171b;outline:none;}',
    'input:focus,textarea:focus,select:focus{border-color:#e6c15a;box-shadow:0 0 0 2px rgba(230,193,90,.16);}',
    'input::placeholder,textarea::placeholder{color:#7d7562;}',
    'select option{background:#17171b;color:#f2ead6;}',
    'textarea{resize:vertical;min-height:44px;}',
    '.grid2{display:grid;grid-template-columns:1fr 1fr;gap:6px 8px;}',
    '.grid2 .full{grid-column:1 / -1;}',
    '.inline{display:flex;align-items:center;gap:4px;}',
    '.hint{font-size:11.5px;color:#9a8f76;line-height:1.5;margin-top:6px;}',
    '.foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 12px;border-top:1px solid rgba(230,193,90,.2);font-size:11.5px;color:#a89c80;flex:0 0 auto;background:#0e0f11;}',
    '.foot .msg{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.foot .msg.ok{color:#f3cd68;}',
    '.foot .msg.err{color:#ff7b6e;}',
    '.linkbtn{all:unset;cursor:pointer;color:#f0c75e;font-size:11.5px;white-space:nowrap;}',
    '.linkbtn:hover{text-decoration:underline;}',
    '.hide{display:none!important;}',
    '.bar{height:6px;border-radius:3px;background:#1c1c20;overflow:hidden;margin-top:6px;}',
    '.bar>i{display:block;height:100%;width:0;background:linear-gradient(90deg,#b8892a,#f5d77a);transition:width .2s;}',
    '.asset{display:flex;flex-direction:column;gap:2px;margin:2px 0;}',
    '.asset label{display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;padding:3px 0;color:#e6dcc2;}',
    '.asset .n{color:#a89c80;font-size:11.5px;margin-left:auto;}',
    // 收起后的正方形「虚」字按钮：黑底金字 + 粗黑体
    '.fab{all:unset;cursor:pointer;width:44px;height:44px;display:flex;align-items:center;justify-content:center;border-radius:12px;background:linear-gradient(145deg,#1d1d1d 0%,#050505 100%);color:#f0c75e;font:900 27px/1 "Microsoft YaHei","Microsoft YaHei UI","SimHei","Heiti SC","PingFang SC",sans-serif;letter-spacing:0;box-shadow:0 5px 16px rgba(0,0,0,.5),0 0 0 1.5px #d4af37,inset 0 0 0 1px rgba(255,215,110,.16);text-shadow:0 0 10px rgba(240,199,94,.35);user-select:none;-webkit-user-select:none;}',
    '.fab:hover{box-shadow:0 7px 20px rgba(0,0,0,.62),0 0 0 1.8px #f3cd68,inset 0 0 0 1px rgba(255,215,110,.28);color:#fbe08a;}',
    '.fab:active{transform:scale(.95);}',
    '.fab.hide,.wrap.min{display:none!important;}',
    '.wrap input[type="checkbox"]{accent-color:#d4af37;}',
    // 详情页选图
    '.grp{border:1px solid rgba(230,193,90,.22);border-radius:8px;margin:6px 0;overflow:hidden;background:#15151a;}',
    '.grp.empty{opacity:.5;}',
    '.grp-h{display:flex;align-items:center;gap:6px;padding:5px 8px;background:#1b1914;}',
    '.grp-h .gname{font-weight:700;font-size:12.5px;cursor:pointer;color:#f0e6cc;}',
    '.grp-h .n{color:#a89c80;font-size:11.5px;margin-left:auto;white-space:nowrap;}',
    '.btn.tiny{padding:2px 8px;font-size:11.5px;border-radius:6px;}',
    '.thumbs{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;padding:8px;max-height:204px;overflow:auto;background:#0f1012;}',
    '.thumb{all:unset;position:relative;cursor:pointer;display:block;padding-top:100%;border-radius:6px;overflow:hidden;background:#1d1d22;border:2px solid transparent;box-sizing:border-box;}',
    '.thumb img{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;display:block;}',
    '.thumb i{position:absolute;top:3px;right:3px;width:16px;height:16px;border-radius:4px;background:#111214;border:1.5px solid #e6c15a;color:#f5d77a;font:700 11px/13px -apple-system,sans-serif;text-align:center;font-style:normal;visibility:hidden;box-sizing:border-box;}',
    '.thumb.on{border-color:#e6c15a;}',
    '.thumb.on i{background:#e6c15a;color:#141414;visibility:visible;}',
    '.cols{display:grid;grid-template-columns:1fr 1fr;gap:2px 8px;}',
    '.cols label{display:flex;align-items:center;gap:5px;font-size:12.5px;padding:2px 0;cursor:pointer;color:#e6dcc2;}'
  ].join('');

  function toast(el, text, kind) {
    if (!el) return;
    el.textContent = text || '';
    el.className = 'msg' + (kind ? ' ' + kind : '');
    clearTimeout(el.__t);
    el.__t = setTimeout(function () { el.textContent = ''; el.className = 'msg'; }, 6000);
  }

  // =====================================================================================================
  //                                          列表页模式
  // =====================================================================================================
  var A_SEL = 'a[href*="item.taobao.com/item.htm"],a[href*="detail.tmall.com/item.htm"],a[href*="item.taobao.com/item"],a[href*="detail.tmall.com/item"]';

  var list = {
    state: { picked: [], settings: { filters: null, copyTpl: '{标题}\t{价格}\t{销量}\t{链接}', collapsed: true, csvCols: ['url'], uiV2: true, listTop: 92 } },
    page: { items: [], map: {}, boxes: {}, cards: {} },
    ui: null,
    scanning: false,
    lastScanAt: 0,
    scanTimer: null,
    saveTimer: null,
    lastHref: ''
  };

  function listMode() {
    // ---------- 基础解析 ----------
    function itemIdFromHref(href) {
      if (!href) return null;
      var m = href.match(/[?&](?:id|itemId|item_id)=(\d{5,})/i);
      if (!m) m = href.match(/\/(?:item|i)\/(\d{6,})\.htm/);
      if (!m) return null;
      if (!/item\.taobao\.com|detail\.tmall\.com|tmall\.hk/i.test(href) && !/\/item\/\d+/.test(href)) return null;
      return m[1];
    }

    function stripSize(u) {
      if (!u) return '';
      u = String(u).trim();
      if (u.indexOf('//') === 0) u = 'https:' + u;
      if (!/^https?:\/\//i.test(u)) return '';
      u = u.replace(/^http:\/\//i, 'https://');
      u = u.split('#')[0];
      var q = u.indexOf('?');
      if (q > 0) u = u.slice(0, q);
      var m = u.match(/^(.*?\.(?:jpe?g|png|webp|gif))_[^\/]*$/i);
      if (m) u = m[1];
      return u;
    }

    function containsOtherItem(el, id) {
      var as = el.querySelectorAll(A_SEL);
      for (var i = 0; i < as.length; i++) {
        var d = itemIdFromHref(as[i].href || as[i].getAttribute('href') || '');
        if (d && d !== id) return true;
      }
      return false;
    }

    // 找每张商品卡片的根节点：从商品链接一路往上爬，直到父节点里出现别的商品 ID 为止
    function clusterCards() {
      var anchors = document.querySelectorAll(A_SEL);
      var best = new Map();
      for (var i = 0; i < anchors.length; i++) {
        var a = anchors[i];
        var href = a.href || a.getAttribute('href') || '';
        var id = itemIdFromHref(href);
        if (!id) continue;
        if (a.offsetParent === null && a.getClientRects().length === 0) continue; // 隐藏的
        var w = (a.innerText || '').trim().length;
        var prev = best.get(id);
        if (!prev || w > prev.w) best.set(id, { el: a, w: w });
      }
      var cards = new Map();
      best.forEach(function (v, id) {
        var node = v.el, card = v.el;
        for (var d = 0; d < 14; d++) {
          var p = node.parentElement;
          if (!p || p === document.body || p === document.documentElement) break;
          if (p.id === 'tbtk-host') break;
          if (containsOtherItem(p, id)) break;
          var pr = p.getBoundingClientRect();
          if (pr.height > Math.max(window.innerHeight * 0.92, 900)) break;
          card = p;
          node = p;
        }
        cards.set(id, card);
      });
      return cards;
    }

    function parseItem(card, id) {
      var inner = '';
      try { inner = card.textContent || ''; } catch (e) {}
      var text = clean(card.innerText || inner);
      if (text.length < 4) return null;

      var links = card.querySelectorAll('a');
      var title = '';
      function consider(t) {
        t = clean(t);
        if (!t || t.length <= title.length) return;
        if (/^[¥￥\d\s.,+\-~%]+$/.test(t)) return;
        if (/^(包邮|天猫|旗舰店|预售|新品|二手|广告|视频|直播)$/.test(t)) return;
        title = t;
      }
      var titleEl = card.querySelector('[class*="title" i],[class*="Title"]');
      if (titleEl) consider(titleEl.innerText || titleEl.getAttribute('title') || '');
      for (var i = 0; i < links.length; i++) consider(links[i].innerText || links[i].getAttribute('title') || '');
      var imgEl = card.querySelector('img[alt]');
      if (imgEl) consider(imgEl.alt);
      title = title.slice(0, 180);

      // 价格
      var price = null, priceText = '';
      var priceEls = card.querySelectorAll('[class*="price" i],[class*="Price"]');
      for (var pi = 0; pi < priceEls.length; pi++) {
        var pt = clean(priceEls[pi].innerText);
        if (!pt || pt.length > 40) continue;
        var pm = pt.match(/[¥￥]\s*([\d,]+(?:\.\d{1,2})?)/);
        if (pm) {
          var pv = parseFloat(pm[1].replace(/,/g, ''));
          if (isFinite(pv) && pv > 0 && pv < 1e7) { price = pv; priceText = pm[0]; break; }
        }
      }
      if (price === null) {
        var gm = text.match(/[¥￥]\s*([\d,]+(?:\.\d{1,2})?)/);
        if (gm) {
          var gv = parseFloat(gm[1].replace(/,/g, ''));
          if (isFinite(gv) && gv > 0 && gv < 1e7) { price = gv; priceText = gm[0]; }
        }
      }

      // 销量
      var salesText = '', salesNum = null;
      var sm = text.match(/(\d+(?:\.\d+)?)\s*(万)?\s*\+?\s*(?:人付款|人收货|人已购|人已买|人已付款|人加购|人看过|件已售|笔|已售|月销|销量)/);
      if (sm) {
        salesText = clean(sm[0]);
        var sn = parseFloat(sm[1]);
        if (sm[2]) sn *= 10000;
        if (isFinite(sn)) salesNum = Math.round(sn);
      }

      // 店铺
      var shop = '';
      var shopEl = card.querySelector('[class*="shopName" i],[class*="ShopName"],[class*="shop-name"],[class*="shopname" i],[class*="seller" i],[class*="Shop"]');
      if (shopEl) {
        var st = clean(shopEl.innerText);
        if (st && st.length <= 40 && !/^[¥￥\d.\s]+$/.test(st)) shop = st;
      }

      var firstHref = '';
      var firstAnchor = card.querySelector(A_SEL);
      if (firstAnchor) firstHref = firstAnchor.href || firstAnchor.getAttribute('href') || '';
      if (!shop) {
        for (var li = 0; li < links.length; li++) {
          var lh = links[li].href || '';
          if (/shop\d*\.taobao\.com|tmall\.com\/(?:shop|index)|shop\.taobao\.com|\/\/(?:shop|store)/.test(lh)) {
            var lt = clean(links[li].innerText);
            if (lt && lt.length <= 40) { shop = lt; break; }
          }
        }
      }

      // 发货地
      var loc = '';
      var locEl = card.querySelector('[class*="procity" i],[class*="location" i],[class*="Location"]');
      if (locEl) {
        var lct = clean(locEl.innerText);
        if (lct && lct.length <= 24) loc = lct;
      }
      if (!loc) {
        var lm = text.match(/(?:发货地|发货|所在地)[:：]?\s*([\u4e00-\u9fa5]{2,10}(?:\s+[\u4e00-\u9fa5]{2,8})?)/);
        if (lm) loc = clean(lm[1]);
      }

      // 平台与标签
      var isTmall = /tmall\.com/i.test(firstHref) || !!card.querySelector('a[href*="detail.tmall.com"]');
      var tags = [];
      if (isTmall) tags.push('天猫');
      if (/包邮/.test(text)) tags.push('包邮');
      if (/旗舰店/.test(text)) tags.push('旗舰店');
      if (/海外|全球购|进口/.test(text)) tags.push('海外');
      if (/预售/.test(text)) tags.push('预售');
      if (/秒杀|限时/.test(text)) tags.push('活动');

      // 主图
      var img = '';
      var imgs = card.querySelectorAll('img');
      for (var ii = 0; ii < imgs.length; ii++) {
        var cand = imgs[ii].getAttribute('data-src') || imgs[ii].getAttribute('data-ks-lazyload') || imgs[ii].getAttribute('data-lazyload') || imgs[ii].currentSrc || imgs[ii].getAttribute('src') || '';
        var su = stripSize(cand);
        if (su && /alicdn\.com|taobao\.com|tmall\.com/i.test(su)) { img = su; break; }
      }

      return {
        id: id,
        title: title,
        price: price,
        priceText: priceText,
        salesText: salesText,
        salesNum: salesNum,
        shop: shop.slice(0, 60),
        loc: loc,
        tags: tags,
        platform: isTmall ? 'tmall' : 'taobao',
        url: isTmall ? ('https://detail.tmall.com/item.htm?id=' + id) : ('https://item.taobao.com/item.htm?id=' + id),
        img: img,
        fromUrl: location.href.slice(0, 300)
      };
    }

    // ---------- 选中状态 ----------
    function pickedIdx(id) {
      var arr = list.state.picked;
      for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return i;
      return -1;
    }
    function isPicked(id) { return pickedIdx(id) >= 0; }

    function saveState() {
      clearTimeout(list.saveTimer);
      list.saveTimer = setTimeout(function () {
        var st = {};
        Object.keys(list.state.settings).forEach(function (k) { if (k !== 'collapsed') st[k] = list.state.settings[k]; });
        var payload = {};
        payload[STORE_KEY] = { picked: list.state.picked, settings: st };
        try { chrome.storage.local.set(payload); } catch (e) {}
      }, 250);
    }

    function addPick(item) {
      var i = pickedIdx(item.id);
      if (i >= 0) list.state.picked[i] = item; else list.state.picked.push(item);
    }
    function removePick(id) {
      var i = pickedIdx(id);
      if (i >= 0) list.state.picked.splice(i, 1);
    }
    function togglePick(id) {
      var item = list.page.map[id];
      if (!item) return;
      if (isPicked(id)) removePick(id); else addPick(item);
      saveState();
      paintAllBoxes();
      refreshUI();
    }

    // ---------- 卡片勾选框 ----------
    var BOX_BASE = 'all:initial!important;position:absolute!important;top:6px!important;left:6px!important;width:22px!important;height:22px!important;display:flex!important;align-items:center!important;justify-content:center!important;border-radius:6px!important;border:2px solid #d4af37!important;background:#141414!important;color:#f5d77a!important;font:800 14px/1 -apple-system,"Segoe UI",sans-serif!important;cursor:pointer!important;z-index:2147483600!important;padding:0!important;margin:0!important;box-shadow:0 1px 4px rgba(0,0,0,.35)!important;box-sizing:border-box!important;';
    var BOX_ON = BOX_BASE + 'background:#e6c15a!important;border-color:#e6c15a!important;color:#141414!important;';

    function stopEv(ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
    }

    function decorateCard(id, card) {
      var box = null;
      try { box = card.querySelector(':scope > .tbtk-check'); } catch (e) { box = null; }
      if (!box) {
        var bs = getComputedStyle(card).position;
        if (bs === 'static') card.style.setProperty('position', 'relative', 'important');
        box = document.createElement('button');
        box.type = 'button';
        box.className = 'tbtk-check';
        box.setAttribute('aria-label', '选中商品');
        box.style.cssText = isPicked(id) ? BOX_ON : BOX_BASE;
        box.textContent = isPicked(id) ? '✓' : '';
        box.addEventListener('mousedown', stopEv, true);
        box.addEventListener('pointerdown', stopEv, true);
        box.addEventListener('click', function (ev) {
          stopEv(ev);
          togglePick(id);
        }, true);
        card.appendChild(box);
      }
      list.page.boxes[id] = box;
      paintBox(id);
    }

    function paintBox(id) {
      var box = list.page.boxes[id];
      if (!box) return;
      var on = isPicked(id);
      box.style.cssText = on ? BOX_ON : BOX_BASE;
      box.textContent = on ? '✓' : '';
    }
    function paintAllBoxes() {
      for (var id in list.page.boxes) paintBox(id);
    }

    // ---------- 扫描 ----------
    function scanNow() {
      if (list.scanning) return;
      list.scanning = true;
      try {
        var cards = clusterCards();
        var items = [], map = {}, boxes = {}, cardsKeep = {};
        cards.forEach(function (card, id) {
          var item = null;
          try { item = parseItem(card, id); } catch (e) { console.warn('[淘宝小工具] 解析商品失败', id, e); }
          if (!item) return;
          items.push(item);
          map[id] = item;
          cardsKeep[id] = card;
          // 已选中的条目，顺手把数据刷新成最新的
          var pi = pickedIdx(id);
          if (pi >= 0) list.state.picked[pi] = item;
        });
        list.page.items = items;
        list.page.map = map;
        list.page.cards = cardsKeep;
        list.page.boxes = {};
        for (var id2 in cardsKeep) decorateCard(id2, cardsKeep[id2]);
      } catch (e) {
        console.error('[淘宝小工具] 扫描出错', e);
      }
      list.scanning = false;
      list.lastScanAt = Date.now();
      refreshUI();
    }

    function scheduleScan(delay) {
      clearTimeout(list.scanTimer);
      list.scanTimer = setTimeout(function () {
        var since = Date.now() - list.lastScanAt;
        if (since < 800) { scheduleScan(800 - since + 50); return; }
        scanNow();
      }, delay || 450);
    }

    // ---------- 筛选 ----------
    function parseNum(v) {
      if (v == null) return null;
      var s = String(v).trim();
      if (!s) return null;
      var m = s.match(/^([\d.]+)\s*(万)?$/);
      if (!m) return null;
      var n = parseFloat(m[1]);
      if (!isFinite(n)) return null;
      if (m[2]) n *= 10000;
      return n;
    }

    function readFilters() {
      var sh = list.ui.shadow;
      function val(id) { var el = sh.getElementById(id); return el ? el.value.trim() : ''; }
      var platformEl = sh.getElementById('f-platform');
      return {
        min: parseNum(val('f-min')),
        max: parseNum(val('f-max')),
        sales: parseNum(val('f-sales')),
        kw: val('f-kw').split(/\s+/).filter(Boolean),
        ex: val('f-ex').split(/\s+/).filter(Boolean),
        shop: val('f-shop'),
        platform: platformEl ? platformEl.value : 'all',
        free: !!(sh.getElementById('f-free') && sh.getElementById('f-free').checked)
      };
    }

    function matchFilter(it, f) {
      if (f.min != null && (it.price == null || it.price < f.min)) return false;
      if (f.max != null && (it.price == null || it.price > f.max)) return false;
      if (f.sales != null && (it.salesNum == null || it.salesNum < f.sales)) return false;
      if (f.kw.length) {
        var t = it.title || '';
        for (var i = 0; i < f.kw.length; i++) if (t.indexOf(f.kw[i]) < 0) return false;
      }
      if (f.ex.length) {
        var t2 = (it.title || '').toLowerCase();
        for (var j = 0; j < f.ex.length; j++) if (t2.indexOf(f.ex[j].toLowerCase()) >= 0) return false;
      }
      if (f.shop && (it.shop || '').indexOf(f.shop) < 0) return false;
      if (f.platform !== 'all' && it.platform !== f.platform) return false;
      if (f.free && (it.tags || []).indexOf('包邮') < 0) return false;
      return true;
    }

    // ---------- 复制 ----------
    function copyTargets() {
      if (list.state.picked.length) return list.state.picked.slice();
      return list.page.items.slice();
    }

    function fillTpl(item, tpl) {
      return tpl.replace(/\{([^{}]+)\}/g, function (m, k) {
        var key = k.trim();
        switch (key) {
          case '标题': case 'title': return item.title || '';
          case '链接': case 'url': return item.url || '';
          case '价格': case 'price': return item.price != null ? String(item.price) : '';
          case '销量': case 'sales': return item.salesText || (item.salesNum != null ? String(item.salesNum) : '');
          case '店铺': case 'shop': return item.shop || '';
          case 'ID': case 'id': return item.id || '';
          case '主图': case 'img': return item.img || '';
          case '发货地': case 'loc': return item.loc || '';
          case '标签': case 'tags': return (item.tags || []).join('/');
          case '平台': case 'platform': return item.platform === 'tmall' ? '天猫' : '淘宝';
          default: return '';
        }
      });
    }

    async function doCopy(label, tpl) {
      var targets = copyTargets();
      if (!targets.length) { toast(list.ui.msg, '当前页面没识别到商品，先等页面加载完', 'err'); return; }
      var text = targets.map(function (it) { return fillTpl(it, tpl); }).filter(function (s) { return s.trim() !== ''; }).join('\n');
      if (!text) { toast(list.ui.msg, '没有可复制的内容', 'err'); return; }
      var ok = await copyText(text);
      toast(list.ui.msg, ok ? ('已复制 ' + targets.length + ' 条' + (label ? '（' + label + '）' : '') + (list.state.picked.length ? '' : '，来源：本页全部')) : '复制失败，请再点一次或用模板里的按钮', ok ? 'ok' : 'err');
    }

    // ---------- 导出 CSV ----------
    var CSV_COLS = [
      { key: 'id', label: '商品ID', get: function (it) { return it.id; } },
      { key: 'title', label: '标题', get: function (it) { return it.title; } },
      { key: 'price', label: '价格', get: function (it) { return it.price != null ? it.price : ''; } },
      { key: 'sales', label: '销量', get: function (it) { return it.salesText || ''; } },
      { key: 'shop', label: '店铺', get: function (it) { return it.shop || ''; } },
      { key: 'loc', label: '发货地', get: function (it) { return it.loc || ''; } },
      { key: 'tags', label: '标签', get: function (it) { return (it.tags || []).join('/'); } },
      { key: 'platform', label: '平台', get: function (it) { return it.platform === 'tmall' ? '天猫' : '淘宝'; } },
      { key: 'url', label: '商品链接', get: function (it) { return it.url || ''; } },
      { key: 'img', label: '主图', get: function (it) { return it.img || ''; } }
    ];

    function escCsv(v) {
      return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    }

    function activeCols() {
      var sel = list.state.settings.csvCols;
      if (!Array.isArray(sel) || !sel.length) sel = ['url'];
      return CSV_COLS.filter(function (c) { return sel.indexOf(c.key) >= 0; });
    }

    function exportCsv(items, tag) {
      if (!items.length) { toast(list.ui.msg, '没有可导出的商品', 'err'); return; }
      var cols = activeCols();
      if (!cols.length) { toast(list.ui.msg, '「设置」里至少勾选一列再导出', 'err'); return; }
      var lines = [cols.map(function (c) { return escCsv(c.label); }).join(',')];
      items.forEach(function (it) {
        lines.push(cols.map(function (c) { return escCsv(c.get(it)); }).join(','));
      });
      var csv = '\ufeff' + lines.join('\r\n');
      var kw = '';
      try { kw = new URLSearchParams(location.search).get('q') || ''; } catch (e) {}
      kw = clean(kw).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 20);
      var fname = ['淘宝商品导出', kw || '全部', tag || '', fmtTimeS(new Date())].filter(Boolean).join('_') + '.csv';
      downloadBlob(fname, new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      toast(list.ui.msg, '已导出 ' + items.length + ' 条（' + cols.length + ' 列）→ ' + fname, 'ok');
    }

    // ---------- 刷新界面 ----------
    function refreshUI() {
      var ui = list.ui;
      if (!ui) return;
      var sh = ui.shadow;
      var pageTotal = list.page.items.length;
      var pickedTotal = list.state.picked.length;
      var pagePicked = 0;
      for (var i = 0; i < list.page.items.length; i++) if (isPicked(list.page.items[i].id)) pagePicked++;
      var stats = sh.getElementById('stats');
      if (stats) {
        stats.innerHTML = '本页识别 <b>' + pageTotal + '</b> 件 · 已选 <b>' + pickedTotal + '</b> 件' + (pageTotal && pagePicked < pickedTotal ? '（本页 ' + pagePicked + '）' : '');
      }
      var cntPicked = sh.getElementById('cnt-picked');
      if (cntPicked) cntPicked.textContent = pickedTotal;
      var f = readFilters();
      var matchCount = 0;
      for (var j = 0; j < list.page.items.length; j++) if (matchFilter(list.page.items[j], f)) matchCount++;
      var cntMatch = sh.getElementById('cnt-match');
      if (cntMatch) cntMatch.textContent = matchCount;
      var tplEl = sh.getElementById('tpl');
      if (tplEl && document.activeElement !== tplEl) tplEl.value = list.state.settings.copyTpl;
    }

    // ---------- 面板 ----------
    function buildPanel() {
      var host = createHost(348);
      var shadow = host.shadow;
      shadow.innerHTML = '<style>' + PANEL_CSS + '</style>' + [
        '<button type="button" class="fab" data-act="expand" title="淘宝小工具（点击展开）">虚</button>',
        '<div class="wrap' + (list.state.settings.collapsed ? ' min' : '') + '" id="wrap">',
        '<div class="head"><div class="t">淘宝小工具<span class="v">v' + VERSION + '</span></div><button type="button" data-act="collapse" title="收起">–</button></div>',
        '<div class="body">',
        '<div class="stats" id="stats">正在识别页面商品…</div>',
        '<div class="tabs"><button type="button" class="tab on" data-tab="copy">复制</button><button type="button" class="tab" data-tab="export">筛选导出</button><button type="button" class="tab" data-tab="settings">设置</button></div>',

        '<div class="pane" data-pane="copy">',
        '<div class="row"><button type="button" class="btn" data-act="copy-titles">复制标题</button><button type="button" class="btn" data-act="copy-links">复制链接</button><button type="button" class="btn" data-act="copy-brief">复制 标题+价格+销量+链接</button></div>',
        '<div class="field"><label>自定义模板（占位符：{标题} {链接} {价格} {销量} {店铺} {ID} {主图} {发货地} {标签} {平台}）</label><textarea id="tpl" rows="2"></textarea></div>',
        '<div class="row"><button type="button" class="btn pri" data-act="copy-tpl">按模板复制</button></div>',
        '<div class="hint">没勾选时默认处理「本页全部识别到的商品」；勾选后只处理已勾选的（含历史页累积的）。</div>',
        '</div>',

        '<div class="pane hide" data-pane="export">',
        '<div class="grid2">',
        '<div><label class="field" style="margin:0"><span style="font-size:11.5px;color:#a89c80">价格区间</span><div class="inline"><input id="f-min" type="text" placeholder="最低"><span>–</span><input id="f-max" type="text" placeholder="最高"></div></label></div>',
        '<div><label class="field" style="margin:0"><span style="font-size:11.5px;color:#a89c80">销量 ≥（支持 1万）</span><input id="f-sales" type="text" placeholder="如 500"></label></div>',
        '<div><label class="field" style="margin:0"><span style="font-size:11.5px;color:#a89c80">标题包含（空格=都要有）</span><input id="f-kw" type="text" placeholder="如 防摔 透明"></label></div>',
        '<div><label class="field" style="margin:0"><span style="font-size:11.5px;color:#a89c80">标题排除（空格=含任一即排除）</span><input id="f-ex" type="text" placeholder="如 二手 临期"></label></div>',
        '<div><label class="field" style="margin:0"><span style="font-size:11.5px;color:#a89c80">店铺包含</span><input id="f-shop" type="text" placeholder="店铺关键词"></label></div>',
        '<div><label class="field" style="margin:0"><span style="font-size:11.5px;color:#a89c80">平台</span><select id="f-platform"><option value="all">全部</option><option value="tmall">天猫</option><option value="taobao">淘宝</option></select></label></div>',
        '</div>',
        '<div class="row" style="margin-top:8px"><label class="chk"><input type="checkbox" id="f-free"> 仅包邮</label><label class="chk" style="margin-left:10px"><input type="checkbox" id="f-keep" checked disabled> 翻页保留已选（固定开启）</label></div>',
        '<div class="row"><button type="button" class="btn" data-act="apply-filter">勾选符合条件</button><button type="button" class="btn" data-act="all">全选本页</button><button type="button" class="btn" data-act="invert">反选本页</button></div>',
        '<div class="row" style="border-top:1px dashed #eee;padding-top:8px"><button type="button" class="btn pri" data-act="export-picked">导出已选 CSV（<span id="cnt-picked">0</span>）</button><button type="button" class="btn" data-act="export-match">导出当前页符合条件（<span id="cnt-match">0</span>）</button></div>',
        '<div class="hint">翻页后已勾选的商品会保留在「已选」里，可以连续勾几页最后一起导出。导出文件用 Excel 直接打开。</div>',
        '</div>',

        '<div class="pane hide" data-pane="settings">',
        '<div class="field"><label>导出的 CSV 包含哪些列（只导出勾选的，顺序固定）</label>',
        '<div class="cols" id="cols">',
        CSV_COLS.map(function (c) {
          return '<label><input type="checkbox" data-col="' + c.key + '"> ' + c.label + '</label>';
        }).join(''),
        '</div></div>',
        '<div class="hint">默认只勾选「商品链接」，导出的 CSV 就一列链接，最干净。需要标题、价格、销量等字段在 Excel 里继续筛选时，再把对应列勾上。修改后立即生效。</div>',
        '</div>',

        '</div>',
        '<div class="foot"><span class="msg" id="msg"></span><button type="button" class="linkbtn" data-act="clear-picked">清空已选</button></div>',
        '</div>'
      ].join('');

      list.ui = { host: host.host, shadow: shadow, msg: shadow.getElementById('msg'), fab: shadow.querySelector('.fab'), wrap: shadow.getElementById('wrap') };
      restoreCols();

      // 事件
      shadow.addEventListener('click', async function (ev) {
        var t = ev.target && ev.target.closest ? ev.target.closest('[data-act],[data-tab]') : null;
        if (!t) return;
        var tab = t.getAttribute('data-tab');
        if (tab) {
          var tabs = shadow.querySelectorAll('.tab');
          for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('on', tabs[i] === t);
          var panes = shadow.querySelectorAll('.pane');
          for (var j = 0; j < panes.length; j++) panes[j].classList.toggle('hide', panes[j].getAttribute('data-pane') !== tab);
          return;
        }
        var act = t.getAttribute('data-act');
        if (act === 'expand') {
          list.state.settings.collapsed = false;
          applyCollapsed();
          saveState();
          refreshUI();
          return;
        }
        if (act === 'collapse') {
          list.state.settings.collapsed = true;
          applyCollapsed();
          saveState();
          return;
        }
        if (act === 'copy-titles') { doCopy('标题', '{标题}'); return; }
        if (act === 'copy-links') { doCopy('链接', '{链接}'); return; }
        if (act === 'copy-brief') { doCopy('标题+价格+销量+链接', '{标题}\t{价格}\t{销量}\t{链接}'); return; }
        if (act === 'copy-tpl') {
          var tplEl = shadow.getElementById('tpl');
          var tpl = (tplEl && tplEl.value || '').trim();
          if (!tpl) { toast(list.ui.msg, '模板是空的，写点内容再点', 'err'); return; }
          list.state.settings.copyTpl = tpl;
          saveState();
          doCopy('自定义模板', tpl);
          return;
        }
        if (act === 'apply-filter') {
          var f = readFilters();
          persistFilters(f);
          var n = 0;
          for (var k = 0; k < list.page.items.length; k++) {
            var it = list.page.items[k];
            if (matchFilter(it, f) && !isPicked(it.id)) { addPick(it); n++; }
          }
          saveState();
          paintAllBoxes();
          refreshUI();
          toast(list.ui.msg, n ? ('已按条件勾选 ' + n + ' 件') : '没有新符合条件（或已全被勾选）', n ? 'ok' : '');
          return;
        }
        if (act === 'all') {
          var added = 0;
          for (var a = 0; a < list.page.items.length; a++) {
            var ai = list.page.items[a];
            if (!isPicked(ai.id)) { addPick(ai); added++; }
          }
          saveState(); paintAllBoxes(); refreshUI();
          toast(list.ui.msg, added ? ('已勾选本页 ' + added + ' 件') : '本页已经全选', added ? 'ok' : '');
          return;
        }
        if (act === 'invert') {
          for (var b = 0; b < list.page.items.length; b++) {
            var bi = list.page.items[b];
            if (isPicked(bi.id)) removePick(bi.id); else addPick(bi);
          }
          saveState(); paintAllBoxes(); refreshUI();
          return;
        }
        if (act === 'export-picked') { exportCsv(list.state.picked.slice(), '已选'); return; }
        if (act === 'export-match') {
          var ff = readFilters();
          persistFilters(ff);
          var arr = list.page.items.filter(function (x) { return matchFilter(x, ff); });
          exportCsv(arr, '筛选');
          return;
        }
        if (act === 'clear-picked') {
          list.state.picked = [];
          saveState(); paintAllBoxes(); refreshUI();
          toast(list.ui.msg, '已清空已选', 'ok');
          return;
        }
      });

      // 输入变化时刷新计数
      shadow.addEventListener('input', function (ev) {
        var id = ev.target && ev.target.id;
        if (id && /^f-/.test(id)) {
          var f = readFilters();
          persistFilters(f);
          refreshUI();
        }
      });
      shadow.addEventListener('change', function (ev) {
        var t = ev.target;
        if (!t) return;
        var id = t.id;
        if (id && /^f-/.test(id)) { var f = readFilters(); persistFilters(f); refreshUI(); return; }
        if (t.getAttribute && t.getAttribute('data-col') != null) {
          // CSV 列设置
          var on = {};
          var boxes = shadow.querySelectorAll('[data-col]');
          for (var i = 0; i < boxes.length; i++) if (boxes[i].checked) on[boxes[i].getAttribute('data-col')] = 1;
          var cols = CSV_COLS.filter(function (c) { return on[c.key]; }).map(function (c) { return c.key; });
          if (!cols.length) {
            t.checked = true;
            toast(list.ui.msg, '至少保留一列，不然导出来是空文件', 'err');
            return;
          }
          list.state.settings.csvCols = cols;
          saveState();
          toast(list.ui.msg, '导出列已更新：' + CSV_COLS.filter(function (c) { return on[c.key]; }).map(function (c) { return c.label; }).join('、'), 'ok');
        }
      });

      applyCollapsed();
    }

    function applyCollapsed() {
      var ui = list.ui;
      if (!ui) return;
      var c = !!list.state.settings.collapsed;
      if (ui.wrap) ui.wrap.classList.toggle('min', c);
      if (ui.fab) ui.fab.classList.toggle('hide', !c);
      ui.host.style.setProperty('width', c ? '44px' : '348px', 'important');
    }

    function restoreCols() {
      var ui = list.ui;
      if (!ui) return;
      var sel = activeCols().map(function (c) { return c.key; });
      var boxes = ui.shadow.querySelectorAll('[data-col]');
      for (var i = 0; i < boxes.length; i++) boxes[i].checked = sel.indexOf(boxes[i].getAttribute('data-col')) >= 0;
    }

    function persistFilters(f) {
      list.state.settings.filters = {
        min: f.min, max: f.max, sales: f.sales, kw: f.kw.join(' '), ex: f.ex.join(' '), shop: f.shop, platform: f.platform, free: f.free
      };
    }
    function restoreFilters() {
      var f = list.state.settings.filters;
      if (!f) return;
      var sh = list.ui.shadow;
      function set(id, v) { var el = sh.getElementById(id); if (el && v != null) el.value = v; }
      set('f-min', f.min != null ? String(f.min) : '');
      set('f-max', f.max != null ? String(f.max) : '');
      set('f-sales', f.sales != null ? String(f.sales) : '');
      set('f-kw', f.kw || '');
      set('f-ex', f.ex || '');
      set('f-shop', f.shop || '');
      var pf = sh.getElementById('f-platform'); if (pf && f.platform) pf.value = f.platform;
      var fr = sh.getElementById('f-free'); if (fr) fr.checked = !!f.free;
    }

    // ---------- 启动 ----------
    function loadState() {
      return new Promise(function (resolve) {
        try {
          chrome.storage.local.get([STORE_KEY], function (res) {
            var s = res && res[STORE_KEY];
            if (s && typeof s === 'object') {
              if (Array.isArray(s.picked)) {
                list.state.picked = s.picked.filter(function (x) { return x && x.id && x.title; });
              }
              if (s.settings && typeof s.settings === 'object') {
                Object.keys(s.settings).forEach(function (k) { list.state.settings[k] = s.settings[k]; });
              }
            }
            // 老版本（1.0.x）升级迁移：1.1.0 起默认收起、CSV 默认只导链接
            var st = list.state.settings;
            if (st.uiV2 !== true) {
              st.collapsed = true;
              st.csvCols = ['url'];
              st.uiV2 = true;
            }
            if (!Array.isArray(st.csvCols) || !st.csvCols.length) st.csvCols = ['url'];
            // 每次打开页面都默认收起，不沿用上次是否展开
            st.collapsed = true;
            resolve();
          });
        } catch (e) { resolve(); }
      });
    }

    function startWatchers() {
      // DOM 变化（无限滚动、翻页 Ajax）时重新扫描
      var mo = new MutationObserver(function (muts) {
        if (list.scanning) return;
        if (Date.now() - list.lastScanAt < 400) return;
        for (var i = 0; i < muts.length; i++) {
          var m = muts[i];
          var tgt = m.target && m.target.nodeType === 1 ? m.target : (m.target && m.target.parentElement);
          if (tgt && tgt.closest && tgt.closest('#tbtk-host')) continue;
          var allOurs = m.addedNodes && m.addedNodes.length > 0;
          if (allOurs) {
            for (var j = 0; j < m.addedNodes.length; j++) {
              var n = m.addedNodes[j];
              if (!(n.nodeType === 1 && (n.id === 'tbtk-host' || (n.classList && n.classList.contains('tbtk-check'))))) { allOurs = false; break; }
            }
            if (allOurs) continue;
          }
          scheduleScan(500);
          return;
        }
      });
      try { mo.observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}

      window.addEventListener('scroll', function () { scheduleScan(650); }, { passive: true, capture: true });

      // SPA 路由变化
      list.lastHref = location.href;
      setInterval(function () {
        if (location.href === list.lastHref) return;
        list.lastHref = location.href;
        list.page = { items: [], map: {}, boxes: {}, cards: {} };
        scanNow();
      }, 1200);
    }

    async function boot() {
      buildPanel();
      await loadState();
      restoreFilters();
      restoreCols();
      applyCollapsed();
      refreshUI();
      startWatchers();
      scanNow();
      // 页面慢的话再补扫两次
      setTimeout(scanNow, 1500);
      setTimeout(scanNow, 4000);
    }

    boot();
  }

  // =====================================================================================================
  //                                          详情页模式
  // =====================================================================================================
  function detailMode() {
    var d = {
      id: '',
      title: '',
      assets: { main: [], sku: [], detail: [], video: [] },
      // 每张素材的勾选状态：url -> 0 表示取消，1 表示选中；未出现的视为默认选中
      sel: { main: {}, sku: {}, detail: {}, video: {} },
      ui: null,
      busy: false,
      collapsed: true,
      titleEl: null,
      bar: null,
      titleTriedAt: 0,
      titleAt: 0,
      lastScanAt: 0,
      category: null
    };
    var detailScanTimer = null;
    var AUTO_SCAN_INTERVAL = 5000; // 页面自己变动时，自动重扫最快 5 秒一次，用户点按钮不受限

    function getDetailId() {
      var m = location.search.match(/[?&]id=(\d{5,})/);
      if (m) return m[1];
      m = location.pathname.match(/\/item\/(\d{5,})\.htm/);
      return m ? m[1] : '';
    }

    function detailLink() {
      var id = d.id || getDetailId();
      if (!id) return location.href.split('#')[0];
      return /(^|\.)tmall\.com$/.test(HOST) ? ('https://detail.tmall.com/item.htm?id=' + id) : ('https://item.taobao.com/item.htm?id=' + id);
    }

    // ---------- 素材勾选状态 ----------
    function isSel(g, url) {
      var m = d.sel[g];
      return !(m && m[url] === 0);
    }
    function setSel(g, url, on) {
      if (!d.sel[g]) d.sel[g] = {};
      d.sel[g][url] = on ? 1 : 0;
    }
    function selCount(g) {
      var arr = d.assets[g] || [], n = 0;
      for (var i = 0; i < arr.length; i++) if (isSel(g, arr[i])) n++;
      return n;
    }
    function setGroupAll(g, on) {
      var arr = d.assets[g] || [];
      for (var i = 0; i < arr.length; i++) setSel(g, arr[i], on);
    }

    // ---------- 标题旁的「复制标题 / 复制链接」按钮 ----------
    // 淘宝新版详情页标题不一定是 <h1>，也不一定在普通 DOM 里（可能在 Shadow DOM / 带随机后缀的 class），
    // 所以这里按「文本和页面标题对得上 + 位置靠上 + class 含 title」打分找标题，找到后把按钮插在标题节点【后面】，
    // 不塞进标题元素内部（避免被标题的 nowrap / overflow 裁剪掉）。
    var TITLE_CSS = [
      '.tbtk-title-btns{display:inline-flex!important;align-items:center;gap:6px;margin:4px 0 4px 8px;vertical-align:middle;white-space:nowrap;line-height:1;}',
      '.tbtk-tb{all:unset!important;box-sizing:border-box!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;height:28px!important;padding:0 10px!important;margin:0!important;border:1px solid #d4af37!important;border-radius:6px!important;background:#141414!important;color:#f0c75e!important;font:700 13px/1 -apple-system,"Microsoft YaHei",sans-serif!important;letter-spacing:0!important;cursor:pointer!important;user-select:none!important;-webkit-user-select:none!important;white-space:nowrap!important;}',
      '.tbtk-tb:hover{background:#e6c15a!important;border-color:#e6c15a!important;color:#141414!important;}',
      '.tbtk-tb.done{background:#e6c15a!important;border-color:#e6c15a!important;color:#141414!important;}',
      '.tbtk-cat{display:inline-block!important;max-width:240px!important;overflow:hidden!important;text-overflow:ellipsis!important;line-height:26px!important;text-align:center;vertical-align:middle;}'
    ].join('');

    function injectStyleInto(root) {
      if (!root) return;
      try {
        if (root === document) {
          if (document.getElementById('tbtk-title-style')) return;
          var st = document.createElement('style');
          st.id = 'tbtk-title-style';
          st.textContent = TITLE_CSS;
          (document.head || document.documentElement).appendChild(st);
        } else {
          if (root.querySelector && root.querySelector('style[data-tbtk="title"]')) return;
          var st2 = document.createElement('style');
          st2.setAttribute('data-tbtk', 'title');
          st2.textContent = TITLE_CSS;
          root.appendChild(st2);
        }
      } catch (e) {}
    }

    function deepRoots() {
      var roots = [document];
      try {
        var all = document.querySelectorAll('*');
        for (var i = 0; i < all.length; i++) if (all[i].shadowRoot) roots.push(all[i].shadowRoot);
      } catch (e) {}
      return roots;
    }

    function queryAllDeep(sel) {
      var out = [], roots = deepRoots();
      for (var r = 0; r < roots.length; r++) {
        try {
          var list = roots[r].querySelectorAll(sel);
          for (var i = 0; i < list.length; i++) out.push(list[i]);
        } catch (e) {}
      }
      return out;
    }

    function titleTextFrom(el) {
      if (!el) return '';
      var c = el.cloneNode(true);
      var bs = c.querySelector ? c.querySelectorAll('.tbtk-title-btns') : null;
      if (bs) for (var i = 0; i < bs.length; i++) bs[i].remove();
      return clean(c.innerText || c.textContent || '');
    }

    function cleanDocTitle() {
      return clean(document.title || '').replace(/\s*[-_—|]\s*(淘宝网|天猫.*|tmall.*|淘宝搜索|taobao).*$/i, '').trim();
    }

    // 给「像商品标题」的元素打分；不像的返回 -1，宁可找不到也不乱塞
    function titleScore(el) {
      if (!el || el.nodeType !== 1) return -1;
      var tag = el.tagName;
      if (/^(SCRIPT|STYLE|META|LINK|TITLE|HEAD|HTML|BODY|NOSCRIPT|TEMPLATE)$/.test(tag)) return -1;
      var cls = typeof el.className === 'string' ? el.className : '';
      if (cls.indexOf('tbtk-') >= 0) return -1;
      if (el.closest && el.closest('#tbtk-host')) return -1;
      var r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return -1;
      var t = titleTextFrom(el);
      if (t.length < 4 || t.length > 160) return -1;
      if (/推荐|猜你喜欢|看了又看|相似宝贝|评价|宝贝详情|参数信息|加入购物车|立即购买|领券|已售|月销|¥|￥/.test(t)) return -1;
      // 排除推荐 / 评价 / 页脚区域里的元素
      var p = el, depth = 0;
      while (p && p !== document.body && p !== document.documentElement && depth < 7) {
        var pc = (typeof p.className === 'string' ? p.className : '') + ' ' + (p.id || '');
        if (/recommend|similar|guess|rate|comment|feed-|footer|bottom-?bar|related/i.test(pc)) return -1;
        var pr = p.parentElement || (p.getRootNode && p.getRootNode().host) || null;
        p = pr;
        depth++;
      }
      var score = 0;
      if (/title/i.test(cls)) score += 20;
      if (/mainTitle|MainTitle|ItemTitle|itemTitle|goodsTitle|goods-title|tb-main-title|item-name|itemName/i.test(cls)) score += 35;
      if (tag === 'H1') score += 20;
      else if (tag === 'H2') score += 5;
      var dt = cleanDocTitle();
      if (dt && dt.length >= 5) {
        var a = t.slice(0, 12), b = dt.slice(0, 12);
        if ((a.length >= 5 && dt.indexOf(a) >= 0) || (b.length >= 5 && t.indexOf(b) >= 0)) score += 70;
      }
      if (r.top >= -20 && r.top < 650) score += 20;
      else if (r.top < 1300) score += 6;
      score += Math.min(t.length, 60) / 6;
      return score;
    }

    function findTitleEl() {
      var roots = deepRoots();
      var cands = [];
      for (var r = 0; r < roots.length; r++) {
        var list;
        try { list = roots[r].querySelectorAll('h1,[class*="title" i],[data-title]'); } catch (e) { continue; }
        for (var i = 0; i < list.length; i++) cands.push(list[i]);
      }
      var best = null, bestScore = -1;
      for (var k = 0; k < cands.length; k++) {
        var el = cands[k];
        var sc = titleScore(el);
        if (sc > bestScore) { bestScore = sc; best = el; }
      }
      if (!best || bestScore < 30) return null;
      // 标题被拆成多层 span 时，往上爬到「整段文本仍等于标题」的最外层，让按钮跟在整段标题后面
      var t = titleTextFrom(best);
      var cur = best;
      for (var d = 0; d < 5; d++) {
        var par = cur.parentElement;
        if (!par || par === document.body || par === document.documentElement) break;
        if (par.closest && par.closest('#tbtk-host')) break;
        var pr = par.getBoundingClientRect();
        if (pr.width <= 0 || pr.height <= 0) break;
        if (titleTextFrom(par) !== t) break;
        if (par.querySelector('img,video,button,input')) break;
        cur = par;
      }
      return cur;
    }

    function pageTitleText() {
      var el = (d.titleEl && d.titleEl.isConnected) ? d.titleEl : findTitleEl();
      var t = el ? titleTextFrom(el) : '';
      if (t) return t;
      return cleanDocTitle();
    }

    // ---------- 宝贝类目：优先读页面已有数据，不主动调接口 ----------
    function readCategory() {
      var res = { name: '', path: [], source: '', debug: [], keys: {} };
      function addDbg(t) { if (res.debug.length < 14) res.debug.push(t); }
      function okName(t) {
        t = clean(t);
        if (!t || t.length < 2 || t.length > 30) return false;
        if (/[{}<>"\\]|https?:|\/\//.test(t)) return false;
        if (/^\d+$/.test(t)) return false;
        if (/^(类目|分类|商品类目|所属类目|全部类目)$/.test(t)) return false;
        return /[\u4e00-\u9fa5A-Za-z]/.test(t);
      }
      function parsePathArr(raw) {
        var arr = null;
        try { arr = JSON.parse(raw); } catch (e) { return []; }
        if (!Array.isArray(arr)) return [];
        var names = [];
        for (var i = 0; i < arr.length && i < 8; i++) {
          var it = arr[i];
          var t = typeof it === 'string' ? it : (it && (it.name || it.title || it.categoryName || it.catName)) || '';
          t = clean(t);
          if (t) names.push(t);
        }
        return names;
      }

      // 1) 结构化数据 ld+json（BreadcrumbList / Product）
      try {
        var lds = document.querySelectorAll('script[type="application/ld+json"]');
        for (var i = 0; i < lds.length; i++) {
          var lt = lds[i].textContent || '';
          if (!lt || lt.length > 200000) continue;
          var j = null;
          try { j = JSON.parse(lt); } catch (e) { continue; }
          var list = Array.isArray(j) ? j : [j];
          for (var k = 0; k < list.length; k++) {
            var o = list[k];
            if (!o || typeof o !== 'object') continue;
            if (o['@type'] === 'BreadcrumbList' && Array.isArray(o.itemListElement)) {
              var names = [];
              for (var b = 0; b < o.itemListElement.length && b < 8; b++) {
                var el = o.itemListElement[b];
                var nt = clean((el && (el.name || (el.item && el.item.name))) || '');
                if (nt) names.push(nt);
              }
              if (names.length) addDbg('ld+json BreadcrumbList -> ' + names.join(' > '));
              if (names.length >= 2 && res.path.length < 2) { res.path = names; res.source = 'ld+json'; }
            }
            if (o['@type'] === 'Product' && o.category) {
              var ct = clean(typeof o.category === 'string' ? o.category : ((o.category && o.category.name) || ''));
              if (ct) addDbg('ld+json Product.category -> ' + ct);
              if (okName(ct) && !res.name) { res.name = ct; if (!res.path.length) res.path = [ct]; res.source = res.source || 'ld+json'; }
            }
          }
        }
      } catch (e) {}

      // 2) 页面内嵌脚本（SSR 数据）里的类目字段
      try {
        var scripts = document.querySelectorAll('script:not([src])');
        var chunks = [], total = 0;
        for (var s2 = 0; s2 < scripts.length; s2++) {
          var st = scripts[s2].textContent || '';
          if (!st) continue;
          if (total + st.length > 1200000) continue;
          total += st.length;
          chunks.push(st);
        }
        var blob = chunks.join('\n');
        var COUNT_KEYS = ['categoryId', 'categoryName', 'catId', 'catName', 'cateName', 'cateId', 'categoryPath', 'catPath', 'rootCatId', 'spuCatId', 'itemCatId'];
        for (var kk = 0; kk < COUNT_KEYS.length; kk++) {
          var km = blob.match(new RegExp('"' + COUNT_KEYS[kk] + '"\\s*:', 'g'));
          res.keys[COUNT_KEYS[kk]] = km ? km.length : 0;
        }
        if (blob) {
          var reName = /"(?:categoryName|catName|cateName|category_name|itemCategoryName|leafCategoryName)"\s*:\s*"([^"\\]{2,40})"/g;
          var mm, cnt = 0;
          while ((mm = reName.exec(blob)) && cnt < 5) {
            var nv = clean(mm[1]);
            addDbg('script key -> ' + nv);
            cnt++;
            if (okName(nv) && !res.name) { res.name = nv; res.source = res.source || 'script'; }
          }
          var rePath = /"(?:categoryPath|catPath|catePath|categoryNames?|catNames?)"\s*:\s*(\[[^\[\]]{2,500}\])/g;
          var mp, pcnt = 0;
          while ((mp = rePath.exec(blob)) && pcnt < 4) {
            var pnames = parsePathArr(mp[1]);
            if (pnames.length) addDbg('script path -> ' + pnames.join(' > '));
            pcnt++;
            if (pnames.length >= 2 && res.path.length < 2) { res.path = pnames; res.source = res.source || 'script-path'; }
          }
        }
      } catch (e) {}

      // 3) 可见文字里的「类目：xxx」（比如点了「参数信息」后）
      try {
        var bt = document.body ? (document.body.innerText || '') : '';
        var m3 = bt.match(/(?:商品类目|所属类目|类目)[:：]\s*([^\s|｜,，;；]{2,30})/);
        if (m3 && okName(m3[1])) {
          addDbg('dom text 类目 -> ' + m3[1]);
          if (!res.name) { res.name = m3[1]; res.source = res.source || 'dom-text'; }
        }
      } catch (e) {}

      // 4) class 含 category / cateName / catName 的可见短文本
      try {
        var els = document.querySelectorAll('[class*="category" i],[class*="cateName" i],[class*="catName" i]');
        var lim = Math.min(els.length, 40), hits = 0;
        for (var q = 0; q < lim && hits < 3; q++) {
          var el = els[q];
          var r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          var tx = clean(el.innerText || '');
          if (!okName(tx) || tx.length > 24) continue;
          addDbg('dom class .' + String(el.className).slice(0, 36) + ' -> ' + tx);
          hits++;
          if (!res.name) { res.name = tx; res.source = res.source || 'dom-class'; }
        }
      } catch (e) {}

      // 5) 面包屑导航
      try {
        var cr = document.querySelectorAll('[class*="breadcrumb" i] a,[class*="crumb" i] a,nav[aria-label*="readcrumb" i] a');
        if (cr.length >= 2 && cr.length <= 8) {
          var ns = [];
          for (var w = 0; w < cr.length; w++) { var t5 = clean(cr[w].innerText || ''); if (t5 && t5.length <= 20) ns.push(t5); }
          if (ns.length >= 2 && ns.join('').length <= 80) {
            addDbg('dom crumb -> ' + ns.join(' > '));
            if (res.path.length < 2) { res.path = ns; res.source = res.source || 'dom-crumb'; }
          }
        }
      } catch (e) {}

      if (res.path.length >= 2 && !res.name) res.name = res.path[res.path.length - 1];
      if (res.name && !res.path.length) res.path = [res.name];
      if (!res.name && res.path.length === 1) res.name = res.path[0];
      return res;
    }

    function catLabel() {
      var c = d.category;
      if (c && c.name) return '类目：' + c.name;
      return '类目：未识别';
    }

    function updateCatButton() {
      if (!d.bar || !d.bar.isConnected) return;
      var b = d.bar.querySelector('.tbtk-cat');
      if (!b || b.classList.contains('done')) return;
      if (Date.now() < (b.__hold || 0)) return;
      var want = catLabel();
      if (b.textContent !== want) b.textContent = want;
    }

    async function onTitleBarClick(ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('.tbtk-tb') : null;
      if (!b) return;
      stopEv(ev);
      var kind = b.getAttribute('data-tbtk');
      var restore = function () {
        if (kind === 'copy-cat') { b.textContent = catLabel(); b.classList.remove('done'); }
        else { b.textContent = kind === 'copy-title' ? '复制标题' : '复制链接'; b.classList.remove('done'); }
      };
      if (kind === 'copy-cat') {
        var cat = d.category;
        var ctext = cat && cat.name ? (cat.path && cat.path.length > 1 ? cat.path.join(' > ') : cat.name) : '';
        if (!ctext) {
          b.textContent = '类目未识别';
          clearTimeout(b.__t);
          b.__t = setTimeout(restore, 1500);
          if (d.ui && d.ui.msg) toast(d.ui.msg, '没识别到类目，点面板页脚「页面诊断」复制内容发我', 'err');
          return;
        }
        var okc = await copyText(ctext);
        b.textContent = okc ? '已复制 ✓' : '复制失败';
        b.classList.toggle('done', okc);
        clearTimeout(b.__t);
        b.__t = setTimeout(restore, 1500);
        if (d.ui && d.ui.msg) toast(d.ui.msg, okc ? ('已复制类目：' + ctext) : '复制失败，再点一次', okc ? 'ok' : 'err');
        return;
      }
      var text = kind === 'copy-title' ? (pageTitleText() || d.title) : detailLink();
      if (!text) return;
      var ok = await copyText(text);
      b.textContent = ok ? '已复制 ✓' : '复制失败';
      b.classList.toggle('done', ok);
      clearTimeout(b.__t);
      b.__t = setTimeout(restore, 1500);
      if (d.ui && d.ui.msg) toast(d.ui.msg, ok ? (kind === 'copy-title' ? '已复制标题' : '已复制宝贝链接') : '复制失败，再点一次试试', ok ? 'ok' : 'err');
    }

    function ensureTitleButtons(force) {
      // 已有按钮且还挂在页面上：直接返回
      if (d.bar && d.bar.isConnected) return;
      // 没找到标题时限频重试（页面是 SPA，标题可能晚出现），别每次 DOM 变动都全页扫描
      if (!force && Date.now() - (d.titleTriedAt || 0) < 4000) return;
      d.titleTriedAt = Date.now();
      var el = (d.titleEl && d.titleEl.isConnected) ? d.titleEl : findTitleEl();
      if (!el) return;
      var olds = queryAllDeep('.tbtk-title-btns');
      for (var k = 0; k < olds.length; k++) olds[k].remove();
      var bar = document.createElement('span');
      bar.className = 'tbtk-title-btns';
      bar.innerHTML = '<button type="button" class="tbtk-tb" data-tbtk="copy-title">复制标题</button><button type="button" class="tbtk-tb" data-tbtk="copy-link">复制链接</button><button type="button" class="tbtk-tb tbtk-cat" data-tbtk="copy-cat" title="点击复制类目">' + catLabel() + '</button>';
      bar.addEventListener('mousedown', stopEv, true);
      bar.addEventListener('pointerdown', stopEv, true);
      bar.addEventListener('click', onTitleBarClick, true);
      try { el.insertAdjacentElement('afterend', bar); } catch (e) { return; }
      d.titleEl = el;
      d.bar = bar;
      injectStyleInto(document);
      var root = el.getRootNode ? el.getRootNode() : document;
      if (root && root !== document) injectStyleInto(root);
      updateCatButton();
    }

    function absUrl(u) {
      if (!u) return '';
      u = String(u).trim();
      if (u.indexOf('//') === 0) return 'https:' + u;
      if (/^https?:\/\//i.test(u)) return u;
      if (/^blob:/i.test(u)) return u;
      return '';
    }

    function stripSize(u) {
      if (!u) return '';
      u = u.replace(/^http:\/\//i, 'https://');
      u = u.split('#')[0];
      var q = u.indexOf('?');
      if (q > 0) u = u.slice(0, q);
      var m = u.match(/^(.*?\.(?:jpe?g|png|webp|gif))_[^\/]*$/i);
      if (m) u = m[1];
      return u;
    }

    function isImgUrl(u) {
      return /^https?:\/\//i.test(u) && /\.(jpe?g|png|webp|gif)(\?|$)/i.test(u) && !/\.(svg|ico)(\?|$)/i.test(u);
    }

    function imgSrcOf(img) {
      var cands = [
        img.getAttribute('data-src'),
        img.getAttribute('data-ks-lazyload'),
        img.getAttribute('data-lazyload'),
        img.getAttribute('data-original'),
        img.getAttribute('data-img'),
        img.currentSrc,
        img.getAttribute('src')
      ];
      for (var i = 0; i < cands.length; i++) {
        var u = absUrl(cands[i]);
        if (u && /^https?:/i.test(u) && !/^data:/i.test(u)) return u;
      }
      var ss = img.getAttribute('srcset');
      if (ss) {
        var first = ss.split(',')[0].trim().split(/\s+/)[0];
        return absUrl(first);
      }
      return '';
    }

    function isBadImg(u) {
      return /\.(svg|ico)(\?|$)/i.test(u) || /\/(?:s\.gif|spacer|blank|loading)/i.test(u) || /avatar|logo|icon/i.test(u.split('/').pop() || '');
    }

    function dedupePush(arr, url, seen) {
      if (!url || seen[url]) return;
      seen[url] = 1;
      arr.push(url);
    }

    // ---- 素材收集 ----
    function collectMain() {
      var out = [], seen = {};
      var m = document.querySelector('meta[property="og:image"]');
      if (m && m.content) {
        var u = stripSize(absUrl(m.content));
        if (isImgUrl(u) && !isBadImg(u)) dedupePush(out, u, seen);
      }
      var sels = [
        '[class*="PicGallery"] img', '[class*="picGallery"] img', '[class*="thumbnails"] img', '[class*="Thumbnail"] img',
        '[class*="thumbnail"] img', '.tb-thumb img', '#J_UlThumb img', '[class*="mainPic"] img', '[class*="MainPic"] img',
        '[class*="preview"] img', '[class*="Preview"] img'
      ];
      for (var s = 0; s < sels.length; s++) {
        var imgs = document.querySelectorAll(sels[s]);
        for (var i = 0; i < imgs.length; i++) {
          var img = imgs[i];
          var w = img.getAttribute('width');
          if (w && parseInt(w, 10) > 0 && parseInt(w, 10) < 40) continue;
          var raw = imgSrcOf(img);
          var u2 = stripSize(raw);
          if (!isImgUrl(u2) || isBadImg(u2)) continue;
          if (!/alicdn\.com|taobao\.com|tmall\.com/i.test(u2)) continue;
          dedupePush(out, u2, seen);
        }
      }
      return out.slice(0, 24);
    }

    function collectSku(exclude) {
      var out = [], seen = {};
      (exclude || []).forEach(function (u) { seen[u] = 1; });
      var sels = [
        '[class*="sku"] img', '[class*="Sku"] img', '[class*="saleProp"] img', '[class*="valueItem"] img',
        '[class*="prop"] img', '#J_StrProp img', '.tb-prop img', '[class*="SkuItem"] img'
      ];
      for (var s = 0; s < sels.length; s++) {
        var imgs = document.querySelectorAll(sels[s]);
        for (var i = 0; i < imgs.length; i++) {
          var u = stripSize(imgSrcOf(imgs[i]));
          if (!isImgUrl(u) || isBadImg(u)) continue;
          if (!/alicdn\.com|taobao\.com|tmall\.com/i.test(u)) continue;
          dedupePush(out, u, seen);
        }
      }
      return out.slice(0, 80);
    }

    function collectDetails(exclude) {
      var out = [], seen = {};
      (exclude || []).forEach(function (u) { seen[u] = 1; });
      var sels = [
        '#description img', '#J_DivItemDesc img', '#desc-lazyload-container img', '#J_DetailDesc img',
        '[class*="descV2"] img', '[class*="DetailDesc"] img', '[class*="itemDesc"] img', '[class*="desc--"] img',
        '[class*="desc_"] img', '.detail-desc img', '[id*="desc"] img', '[class*="description"] img'
      ];
      function pushImg(img) {
        var u = stripSize(imgSrcOf(img));
        if (!isImgUrl(u) || isBadImg(u)) return;
        if (!/alicdn\.com|taobao\.com|tmall\.com/i.test(u)) return;
        var cls = (img.className && String(img.className)) || '';
        if (/avatar|logo|icon/i.test(cls)) return;
        var w = parseInt(img.getAttribute('width') || '0', 10);
        if (w > 0 && w < 100) return;
        dedupePush(out, u, seen);
      }
      for (var s = 0; s < sels.length; s++) {
        var imgs = document.querySelectorAll(sels[s]);
        for (var i = 0; i < imgs.length; i++) pushImg(imgs[i]);
      }
      if (!out.length) {
        // 兜底：页面上所有够大的商品图（排除主图/SKU图/图标）
        var all = document.querySelectorAll('img');
        for (var k = 0; k < all.length; k++) {
          var img = all[k];
          var raw = imgSrcOf(img);
          var u = stripSize(raw);
          if (!/alicdn\.com\/imgextra|alicdn\.com\/img\//i.test(u)) continue;
          if (seen[u]) continue;
          if (img.closest && img.closest('header,[class*="header" i],[class*="recommend" i]')) continue;
          var r = img.getBoundingClientRect();
          var wd = r.width || img.naturalWidth || parseInt(img.getAttribute('width') || '0', 10);
          if (wd >= 280) dedupePush(out, u, seen);
        }
      }
      return out.slice(0, 400);
    }

    function collectVideo() {
      var out = [], seen = {};
      function push(u) {
        u = absUrl(u);
        if (!u) return;
        if (!/^blob:/i.test(u)) {
          u = u.replace(/&amp;/g, '&');
          if (!/\.(mp4|m3u8|flv|mov)(\?|$)/i.test(u) && !/cloud\.video\.taobao\.com|vod\.alicdn\.com|video\.taobao\.com/i.test(u)) return;
        }
        var k = u.split('?')[0];
        if (seen[k]) return;
        seen[k] = 1;
        out.push(u);
      }
      var vids = document.querySelectorAll('video');
      for (var i = 0; i < vids.length; i++) {
        var v = vids[i];
        if (v.currentSrc) push(v.currentSrc);
        if (v.getAttribute('src')) push(v.getAttribute('src'));
        var sos = v.querySelectorAll('source');
        for (var j = 0; j < sos.length; j++) push(sos[j].getAttribute('src'));
      }
      var html = '';
      try {
        html = document.documentElement.innerHTML.replace(/\\\//g, '/').replace(/\\u002F/gi, '/');
      } catch (e) {}
      var re = /(?:https?:)?\/\/(?:cloud\.video\.taobao\.com|video\.taobao\.com|vod\.alicdn\.com|ugcvideo\.alicdn\.com)[^"'\s<>\\]+/gi;
      var m;
      while ((m = re.exec(html))) push(m[0]);
      out.sort(function (a, b) {
        var sa = /\.mp4(\?|$)/i.test(a) ? 0 : 1;
        var sb = /\.mp4(\?|$)/i.test(b) ? 0 : 1;
        return sa - sb;
      });
      return out.slice(0, 5);
    }

    function scanDetail(force) {
      d.lastScanAt = Date.now();
      d.id = d.id || getDetailId();
      if (!d.category || !d.category.name) {
        try { d.category = readCategory(); } catch (e) { d.category = { name: '', path: [], source: '', debug: [], keys: {} }; }
      }
      ensureTitleButtons();
      updateCatButton();
      if (d.titleEl && d.titleEl.isConnected) {
        var tNow = titleTextFrom(d.titleEl);
        if (tNow) d.title = tNow.slice(0, 120);
      } else if (!d.title || Date.now() - (d.titleAt || 0) > 4000) {
        var pt = pageTitleText();
        if (pt) d.title = pt.slice(0, 120);
        d.titleAt = Date.now();
      }
      var main = collectMain();
      var sku = collectSku(main);
      var detail = collectDetails(main.concat(sku));
      // 视频一旦找到就不重复全页扫（整页 HTML 跑正则比较重），用户点「重新扫描」才强制重找
      var video = (!force && d.assets.video && d.assets.video.length) ? d.assets.video : collectVideo();
      d.assets = { main: main, sku: sku, detail: detail, video: video };
      renderDetail();
    }

    async function scanDetailFull() {
      // 先一段段滚到底，触发详情图懒加载，再扫描
      var guard = 0, stable = 0;
      function pageH() {
        return Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
      }
      while (guard < 80) {
        guard++;
        var h = pageH();
        var y = Math.min(h, window.innerHeight * 0.85 * guard);
        window.scrollTo(0, y);
        await sleep(170);
        var h2 = pageH();
        if (window.innerHeight + window.scrollY >= h2 - 8) {
          if (h2 === h) { stable++; await sleep(450); } else { stable = 0; }
          if (stable >= 2) break;
        }
      }
      await sleep(350);
      scanDetail(true);
    }

    // ---- 下载 ----
    function dataUrlToBlob(dataUrl) {
      var parts = dataUrl.split(',');
      var mime = (parts[0].match(/data:([^;]+);base64/) || [])[1] || 'application/octet-stream';
      var bin = atob(parts[1]);
      var len = bin.length;
      var arr = new Uint8Array(len);
      for (var i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    }

    function fetchWithTimeout(url, ms) {
      var ctrl = new AbortController();
      var timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms || 45000);
      return fetch(url, { credentials: 'omit', signal: ctrl.signal }).finally(function () { clearTimeout(timer); });
    }

    async function fetchBlob(url) {
      if (/^blob:/i.test(url)) {
        var r0 = await fetch(url);
        if (!r0.ok) throw new Error('blob HTTP ' + r0.status);
        return await r0.blob();
      }
      // 视频域名不带跨域头，直接从后台取，省一次必然失败的请求
      var directBg = /cloud\.video\.taobao\.com|vod\.alicdn\.com|ugcvideo\.alicdn\.com/i.test(url);
      if (!directBg) {
        try {
          var r = await fetchWithTimeout(url, 45000);
          if (r.ok) {
            var b = await r.blob();
            if (b && b.size > 0) return b;
          }
        } catch (e) { /* 走后台兜底 */ }
      }
      var res = await sendBg({ type: 'fetchBase64', url: url });
      if (!res || !res.ok || !res.dataUrl) throw new Error((res && res.error) || '下载失败');
      return dataUrlToBlob(res.dataUrl);
    }

    function extOf(url, mime) {
      var path = String(url || '').split('?')[0].split('#')[0];
      var m = path.match(/\.(jpe?g|png|webp|gif|mp4|mov|m3u8)$/i);
      if (m) return m[1].toLowerCase().replace('jpeg', 'jpg');
      if (/png/i.test(mime)) return 'png';
      if (/webp/i.test(mime)) return 'webp';
      if (/gif/i.test(mime)) return 'gif';
      if (/video|mp4/i.test(mime)) return 'mp4';
      return 'jpg';
    }

    var GROUPS = [
      ['main', '主图', '主图'],
      ['sku', 'SKU图', 'SKU图'],
      ['detail', '详情图', '详情图'],
      ['video', '视频', '视频']
    ];

    function buildList() {
      var out = [];
      GROUPS.forEach(function (g) {
        var arr = d.assets[g[0]] || [];
        arr.forEach(function (u, i) {
          if (!isSel(g[0], u)) return; // 只下载被勾选的那几张
          var isVid = g[0] === 'video';
          out.push({
            group: g[0],
            dir: g[2],
            url: u,
            num: i + 1,
            isVideo: isVid,
            name: g[2] + '_' + (i + 1 < 10 ? '0' : '') + (i + 1) + '.' + (isVid ? (/\.(m3u8)(\?|$)/i.test(u) ? 'm3u8' : 'mp4') : extOf(u, ''))
          });
        });
      });
      return out;
    }

    function setProg(text, pct) {
      if (!d.ui) return;
      var el = d.ui.shadow.getElementById('d-prog');
      var bar = d.ui.shadow.getElementById('d-bar');
      if (el) el.textContent = text || '';
      if (bar) bar.style.width = (pct == null ? 0 : Math.max(0, Math.min(100, pct))) + '%';
    }

    async function startDownload() {
      if (d.busy) return;
      var sh = d.ui.shadow;
      var msgEl = sh.getElementById('d-msg');
      var items = buildList();
      if (!items.length) { toast(msgEl, '没有勾选任何素材', 'err'); return; }
      var badM3u8 = items.filter(function (x) { return /\.m3u8(\?|$)/i.test(x.url); });
      if (badM3u8.length) {
        items = items.filter(function (x) { return !/\.m3u8(\?|$)/i.test(x.url); });
        toast(msgEl, 'm3u8 流媒体视频暂不支持直接下载，已跳过', 'err');
      }
      if (!items.length) return;
      if (d.assets.detail.length === 0) toast(msgEl, '提示：详情图为 0，先点「滚到底加载并重新扫描」', '');
      d.busy = true;
      var btn = sh.querySelector('[data-act="d-download"]');
      if (btn) btn.setAttribute('disabled', 'disabled');

      var stamp = fmtTime(new Date());
      var baseId = d.id || stamp;
      var zid = '淘宝素材_' + baseId;
      var zip = new JSZip();
      var folder = zip.folder(zid);
      var ok = 0, fail = [];

      for (var i = 0; i < items.length; i++) {
        var a = items[i];
        var pct = Math.round((i / items.length) * 90);
        setProg('下载中 ' + (i + 1) + ' / ' + items.length + '：' + a.dir + '/' + a.name, pct);
        try {
          var blob = await fetchBlob(a.url);
          if (!blob || !blob.size) throw new Error('拿到的是空文件');
          // 压缩包里分文件夹：主图/、SKU图/、详情图/、视频/
          folder.file(a.dir + '/' + a.name, blob);
          ok++;
        } catch (err) {
          fail.push(a.name + '：' + ((err && err.message) || '下载失败'));
        }
        await sleep(90);
      }

      var info = '标题：' + (d.title || '') + '\r\n商品ID：' + (d.id || '') + '\r\n商品链接：' + detailLink() + '\r\n导出时间：' + new Date().toLocaleString() + '\r\n本次打包：主图 ' + selCount('main') + '/' + d.assets.main.length + ' 张 / SKU图 ' + selCount('sku') + '/' + d.assets.sku.length + ' 张 / 详情图 ' + selCount('detail') + '/' + d.assets.detail.length + ' 张 / 视频 ' + selCount('video') + '/' + d.assets.video.length + ' 个\r\n';
      if (fail.length) info += '下载失败：\r\n' + fail.join('\r\n') + '\r\n';
      folder.file('素材信息.txt', info);

      if (ok > 0) {
        setProg('打包压缩中…', 94);
        try {
          var zblob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
          downloadBlob(zid + '.zip', zblob);
        } catch (e) {
          toast(msgEl, '打包失败：' + (e && e.message ? e.message : e), 'err');
          d.busy = false;
          if (btn) btn.removeAttribute('disabled');
          setProg('', 0);
          return;
        }
      }
      setProg('', 100);
      d.busy = false;
      if (btn) btn.removeAttribute('disabled');
      var tail = '成功 ' + ok + ' 个' + (fail.length ? '，失败 ' + fail.length + ' 个：' + fail[0] : '') + (fail.length > 1 ? ' 等' : '');
      if (ok > 0) toast(msgEl, '已打包：' + zid + '.zip（' + tail + '）', fail.length ? '' : 'ok');
      else toast(msgEl, '全部下载失败（' + fail[0] + '）', 'err');
    }

    // ---- 面板 ----
    function escAttr(s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    function thumbUrl(u) {
      if (/^blob:/i.test(u)) return u;
      return /alicdn\.com/i.test(u) ? (u + '_120x120q30.jpg') : u;
    }

    function refreshAssetCounts() {
      if (!d.ui) return;
      var sh = d.ui.shadow;
      ['main', 'sku', 'detail', 'video'].forEach(function (g) {
        var total = (d.assets[g] || []).length;
        var n = selCount(g);
        var c = sh.getElementById('c-' + g);
        if (c) c.textContent = n + '/' + total;
        var cb = sh.querySelector('input[data-g="' + g + '"]');
        if (cb) {
          cb.disabled = total === 0;
          cb.checked = total > 0 && n === total;
          cb.indeterminate = n > 0 && n < total;
        }
        var row = sh.querySelector('.grp[data-g="' + g + '"]');
        if (row) row.classList.toggle('empty', total === 0);
        var tbtn = sh.querySelector('[data-act="d-toggle-thumbs"][data-g="' + g + '"]');
        if (tbtn) tbtn.classList.toggle('hide', total === 0);
      });
    }

    function renderThumbs(g) {
      if (!d.ui) return;
      var box = d.ui.shadow.querySelector('.thumbs[data-thumbs="' + g + '"]');
      if (!box) return;
      var arr = d.assets[g] || [];
      if (!arr.length) {
        box.innerHTML = '<div class="hint" style="grid-column:1/-1">没有识别到图片</div>';
        box.dataset.sig = '0';
        return;
      }
      var sig = arr.length + '|' + arr.join(',');
      if (box.dataset.sig === sig && box.dataset.drawn === '1') { paintThumbs(g); return; }
      var html = '';
      arr.forEach(function (u, i) {
        html += '<button type="button" class="thumb' + (isSel(g, u) ? ' on' : '') + '" data-act="d-thumb" data-g="' + g + '" data-i="' + i + '" title="第 ' + (i + 1) + ' 张">' +
          '<img loading="lazy" src="' + escAttr(thumbUrl(u)) + '" data-full="' + escAttr(u) + '" onerror="this.onerror=null;this.src=this.getAttribute(\'data-full\')" alt="">' +
          '<i>✓</i></button>';
      });
      box.innerHTML = html;
      box.dataset.sig = sig;
      box.dataset.drawn = '1';
    }

    function paintThumbs(g) {
      if (!d.ui) return;
      var sh = d.ui.shadow;
      var arr = d.assets[g] || [];
      var btns = sh.querySelectorAll('.thumb[data-g="' + g + '"]');
      for (var i = 0; i < btns.length; i++) {
        var idx = parseInt(btns[i].getAttribute('data-i'), 10);
        btns[i].classList.toggle('on', !!arr[idx] && isSel(g, arr[idx]));
      }
    }

    // 页面诊断：把标题、素材识别情况打包成一段文字，方便反馈真实页面结构
    function diagInfo() {
      var lines = [];
      lines.push('URL: ' + location.origin + location.pathname + '?id=' + (d.id || ''));
      lines.push('docTitle: ' + clean(document.title || ''));
      lines.push('titleEl: ' + (d.titleEl ? (d.titleEl.tagName + '.' + String(d.titleEl.className).slice(0, 70)) : 'NOT FOUND'));
      lines.push('barConnected: ' + !!(d.bar && d.bar.isConnected));
      lines.push('assets: main=' + d.assets.main.length + ' sku=' + d.assets.sku.length + ' detail=' + d.assets.detail.length + ' video=' + d.assets.video.length);
      var ct = d.category || {};
      lines.push('category: ' + (ct.name ? (ct.name + ' | path=' + (ct.path || []).join(' > ') + ' | src=' + (ct.source || '')) : 'NOT FOUND'));
      if (ct.keys) lines.push('catKeys: ' + Object.keys(ct.keys).map(function (k) { return k + '=' + ct.keys[k]; }).join(' '));
      if (ct.debug && ct.debug.length) {
        lines.push('catDebug(' + ct.debug.length + '):');
        for (var cd = 0; cd < ct.debug.length; cd++) lines.push('  ' + ct.debug[cd]);
      }
      lines.push('h1=' + document.querySelectorAll('h1').length + ' video=' + document.querySelectorAll('video').length + ' shadowRoots=' + (deepRoots().length - 1));
      var cands = [];
      try {
        var roots = deepRoots();
        for (var r = 0; r < roots.length && cands.length < 14; r++) {
          var els = roots[r].querySelectorAll('h1,[class*="title" i]');
          for (var i = 0; i < els.length && cands.length < 14; i++) {
            var e = els[i];
            var tt = clean(e.innerText || '');
            if (!tt || tt.length < 4 || tt.length > 100) continue;
            var rr = e.getBoundingClientRect();
            if (rr.width <= 0 || rr.height <= 0) continue;
            var cs = {};
            try { cs = getComputedStyle(e); } catch (x) {}
            cands.push(e.tagName + '.' + String(e.className).slice(0, 50) + ' [top=' + Math.round(rr.top) + ' fs=' + cs.fontSize + ' ov=' + cs.overflow + ' ws=' + cs.whiteSpace + '] "' + tt.slice(0, 30) + '"');
          }
        }
      } catch (e2) {}
      lines.push('titleCandidates(' + cands.length + '):');
      for (var c = 0; c < cands.length; c++) lines.push('  ' + cands[c]);
      return lines.join('\n');
    }

    function renderDetail() {
      if (!d.ui) return;
      var sh = d.ui.shadow;
      var t = sh.getElementById('d-title');
      if (t) t.textContent = (d.title || '商品详情').slice(0, 40);
      refreshAssetCounts();
      // 已经展开过的缩略图区跟着刷新
      var openBoxes = sh.querySelectorAll('.thumbs:not(.hide)');
      for (var i = 0; i < openBoxes.length; i++) {
        var g = openBoxes[i].getAttribute('data-thumbs');
        renderThumbs(g);
        paintThumbs(g);
      }
      var total = d.assets.main.length + d.assets.sku.length + d.assets.detail.length + d.assets.video.length;
      var tip = sh.getElementById('d-tip');
      if (tip) {
        var msg = total === 0
          ? '还没识别到素材。先点「滚到底加载并重新扫描」；仍为 0 就点页脚「页面诊断」，把复制的内容发我。'
          : '点「选图」可逐张勾选/取消；详情图是滚动才加载的，数量偏少时点「滚到底加载并重新扫描」。';
        if (!d.titleEl) msg += '（标题元素没认出来，标题旁的按钮没挂上，点「页面诊断」发我排查）';
        tip.textContent = msg;
      }
    }

    var ASSET_ROWS = [
      ['main', '主图'],
      ['sku', 'SKU 图'],
      ['detail', '详情图'],
      ['video', '主图视频']
    ];

    function applyDetailCollapsed() {
      if (!d.ui) return;
      d.ui.wrap.classList.toggle('min', d.collapsed);
      d.ui.fab.classList.toggle('hide', !d.collapsed);
      d.ui.host.style.setProperty('width', d.collapsed ? '44px' : '320px', 'important');
    }

    function buildDetailPanel() {
      var host = createHost(44); // 默认收起：44px 正方形「虚」字按钮
      var shadow = host.shadow;
      shadow.innerHTML = '<style>' + PANEL_CSS + '</style>' + [
        '<button type="button" class="fab" data-act="d-expand" title="素材下载（点击展开）">虚</button>',
        '<div class="wrap min" id="wrap">',
        '<div class="head"><div class="t">素材下载<span class="v">v' + VERSION + '</span></div><button type="button" data-act="d-collapse" title="收起">–</button></div>',
        '<div class="body">',
        '<div class="stats" id="d-title">读取商品信息…</div>',
        ASSET_ROWS.map(function (r) {
          var g = r[0], label = r[1];
          return '<div class="grp" data-g="' + g + '">' +
            '<div class="grp-h">' +
            '<input type="checkbox" data-g="' + g + '" checked title="全选/全不选">' +
            '<span class="gname">' + label + '</span>' +
            '<span class="n" id="c-' + g + '">0/0</span>' +
            (g !== 'video' ? '<button type="button" class="btn tiny" data-act="d-toggle-thumbs" data-g="' + g + '">选图</button>' : '') +
            '</div>' +
            (g !== 'video' ? '<div class="thumbs hide" data-thumbs="' + g + '"></div>' : '') +
            '</div>';
        }).join(''),
        '<div class="row"><button type="button" class="btn" data-act="d-rescan">重新扫描</button><button type="button" class="btn" data-act="d-scanfull">滚到底加载并重新扫描</button></div>',
        '<div class="row"><button type="button" class="btn pri" data-act="d-download">下载勾选的素材并打包 ZIP</button></div>',
        '<div class="hint" id="d-tip"></div>',
        '<div class="bar"><i id="d-bar"></i></div>',
        '<div class="hint" id="d-prog" style="margin-top:4px;color:#a89c80;"></div>',
        '</div>',
        '<div class="foot"><span class="msg" id="d-msg"></span><button type="button" class="linkbtn" data-act="d-diag">页面诊断</button></div>',
        '</div>'
      ].join('');

      d.ui = { host: host.host, shadow: shadow, fab: shadow.querySelector('.fab'), wrap: shadow.getElementById('wrap'), msg: shadow.getElementById('d-msg') };

      shadow.addEventListener('click', async function (ev) {
        var t = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
        if (!t) return;
        var act = t.getAttribute('data-act');
        if (act === 'd-expand') {
          d.collapsed = false;
          applyDetailCollapsed();
          return;
        }
        if (act === 'd-collapse') {
          d.collapsed = true;
          applyDetailCollapsed();
          return;
        }
        if (act === 'd-toggle-thumbs') {
          var g = t.getAttribute('data-g');
          var box = shadow.querySelector('.thumbs[data-thumbs="' + g + '"]');
          if (!box) return;
          var willOpen = box.classList.contains('hide');
          box.classList.toggle('hide', !willOpen);
          t.textContent = willOpen ? '收起' : '选图';
          if (willOpen) { renderThumbs(g); paintThumbs(g); }
          return;
        }
        if (act === 'd-thumb') {
          var g2 = t.getAttribute('data-g');
          var idx = parseInt(t.getAttribute('data-i'), 10);
          var arr = d.assets[g2] || [];
          var u = arr[idx];
          if (u == null) return;
          setSel(g2, u, !isSel(g2, u));
          t.classList.toggle('on', isSel(g2, u));
          refreshAssetCounts();
          return;
        }
        if (act === 'd-rescan') {
          scanDetail(true);
          toast(d.ui.msg, '已重新扫描', 'ok');
          return;
        }
        if (act === 'd-scanfull') {
          toast(d.ui.msg, '正在滚动页面加载详情图，请稍等…', '');
          await scanDetailFull();
          window.scrollTo(0, 0);
          toast(d.ui.msg, '扫描完成', 'ok');
          return;
        }
        if (act === 'd-download') { startDownload(); return; }
        if (act === 'd-diag') {
          var txt = diagInfo();
          var okc = await copyText(txt);
          toast(d.ui.msg, okc ? '页面诊断信息已复制，直接发给我' : '复制失败，再点一次', okc ? 'ok' : 'err');
          return;
        }
      });

      shadow.addEventListener('change', function (ev) {
        var t = ev.target;
        if (!t || !t.getAttribute) return;
        var g = t.getAttribute('data-g');
        if (g && t.type === 'checkbox' && t.closest && t.closest('.grp-h')) {
          setGroupAll(g, t.checked);
          paintThumbs(g);
          refreshAssetCounts();
        }
      });

      applyDetailCollapsed();
    }

    // 页面自身 DOM 变动（懒加载、轮播、倒计时）触发的自动补扫：合并 + 限频，不让插件给页面添负担
    function scheduleDetailScan() {
      if (detailScanTimer) return;
      var wait = Math.max(800, AUTO_SCAN_INTERVAL - (Date.now() - (d.lastScanAt || 0)));
      detailScanTimer = setTimeout(function () {
        detailScanTimer = null;
        if (document.hidden) return;
        ensureTitleButtons();
        scanDetail();
      }, wait);
    }
    function onPageMutation() {
      // 标题按钮被页面重渲染删掉了就立刻补回去（不做整页扫描）
      if (d.bar && !d.bar.isConnected) ensureTitleButtons();
      scheduleDetailScan();
    }

    function boot() {
      buildDetailPanel();
      scanDetail();
      setTimeout(function () { scanDetail(); }, 1500);
      setTimeout(function () { scanDetail(); }, 4000);
      // 页面懒加载触发后补扫（也用来在被页面重渲染后把标题按钮补回去）
      var mo = new MutationObserver(onPageMutation);
      try { mo.observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
    }

    boot();
  }

  // ============================== 启动 ==============================
  if (MODE === 'list') listMode();
  else if (MODE === 'detail') detailMode();
})();
