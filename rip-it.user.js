// ==UserScript==
// @name         rip-it
// @namespace    rip-it.video.downloader
// @version      1.1.0
// @description  Download videos, images and gifs from X, Reddit, TikTok, Instagram and Facebook straight from the page (X videos can also be saved as a gif). YouTube and audio open cobalt.tools (or your own cobalt server if you set one). No third-party download servers, no ads, no auto-update.
// @match        https://*.youtube.com/*
// @match        https://youtube.com/*
// @match        https://youtu.be/*
// @match        https://*.x.com/*
// @match        https://x.com/*
// @match        https://*.twitter.com/*
// @match        https://twitter.com/*
// @match        https://*.tiktok.com/*
// @match        https://tiktok.com/*
// @match        https://*.instagram.com/*
// @match        https://instagram.com/*
// @match        https://*.facebook.com/*
// @match        https://facebook.com/*
// @match        https://*.reddit.com/*
// @match        https://reddit.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      cdn.syndication.twimg.com
// @connect      *.twimg.com
// @connect      *.fbcdn.net
// @connect      *.cdninstagram.com
// @connect      *.tiktokcdn.com
// @connect      *.tiktokcdn-us.com
// @connect      *.tiktok.com
// @connect      *.tiktokv.com
// @connect      *.akamaized.net
// @connect      *.redd.it
// @connect      localhost
// @connect      127.0.0.1
// @noframes
// @run-at       document-idle
// @license      MIT
// ==/UserScript==

// Based on the MIT-licensed "All-in-One Video Downloader" by classccai, heavily reduced.
//
// What was removed on purpose:
//  - Loader.to / SnapWC servers (your page URLs never leave your browser for a 3rd party)
//  - hard-coded API keys, RSA/AES layer, @require libraries
//  - tenzaa.com banners and links
//  - (YouTube and audio-only are back, but via YOUR cobalt server, see COBALT_URL below)
//  - Trusted Types policy overrides and innerHTML (UI is built with textContent only)
//  - fetches of other pages with your login cookies
//
// Safety properties:
//  - Only HTTPS media URLs on a small allow-list of video CDN hosts are ever downloaded.
//  - On tiktok the hovered video's own page is loaded from tiktok.com (the site you are on) to read its data.
//  - On reddit the post's own json is read from reddit.com (the site you are on), and the sound file
//    is checked with a HEAD request to v.redd.it. Nothing else is contacted.
//  - The "cobalt.tools" and "gif via ezgif.com" rows are manual: only when you click one is a link
//    copied and that website opened. The script itself sends nothing there; once you paste the
//    link, that site can see it.
//  - The gif row converts the mp4 right in your browser with a small built-in encoder.
//  - Apart from those CDNs it only talks to X's own embed API (cdn.syndication.twimg.com)
//    and to YOUR cobalt server (COBALT_URL). Requests to cobalt use alwaysProxy, and the
//    script refuses to download any file that isn't served from your own cobalt origin.
//  - No @updateURL / @downloadURL, so nothing updates this script behind your back.

(function () {
    "use strict";

    var host = location.hostname;
    var platform =
        /(^|\.)(x|twitter)\.com$/.test(host) ? "twitter" :
        /(^|\.)tiktok\.com$/.test(host) ? "tiktok" :
        /(^|\.)instagram\.com$/.test(host) ? "instagram" :
        /(^|\.)facebook\.com$/.test(host) ? "facebook" :
        /(^|\.)(youtube\.com|youtu\.be)$/.test(host) ? "youtube" :
        /(^|\.)reddit\.com$/.test(host) ? "reddit" : "";
    if (!platform) return;

    // ---------------------------------------------------------------
    // YOUR self-hosted cobalt server (https://github.com/imputnet/cobalt)
    // If you change the host, also change the two "@connect localhost / 127.0.0.1"
    // lines in the header to match. Leave the key empty unless YOUR instance needs one.
    // ---------------------------------------------------------------
    // Leave COBALT_URL empty if you don't run your own server (the "via your cobalt" rows
    // are then hidden and only the "Open cobalt.tools" row is added).
    var COBALT_URL = "";
    var COBALT_API_KEY = "";

    function isCobaltUrl(u) {
        try { return new URL(u).origin === new URL(COBALT_URL).origin; } catch (e) { return false; }
    }

    function cobaltResolve(pageUrl, params) {
        return new Promise(function (resolve, reject) {
            var headers = { "Accept": "application/json", "Content-Type": "application/json" };
            if (COBALT_API_KEY) headers["Authorization"] = "Api-Key " + COBALT_API_KEY;
            var body = Object.assign({ url: pageUrl, alwaysProxy: true, filenameStyle: "basic" }, params);
            GM_xmlhttpRequest({
                method: "POST",
                url: COBALT_URL,
                headers: headers,
                data: JSON.stringify(body),
                timeout: 60000,
                onload: function (res) {
                    var d;
                    try { d = JSON.parse(res.responseText); } catch (e) { return reject(new Error("Unexpected reply from cobalt")); }
                    var item = null;
                    if (d.status === "tunnel" || d.status === "redirect") item = d;
                    else if (d.status === "picker" && d.picker) {
                        item = d.picker.filter(function (p) { return p.type === "video"; })[0] || d.picker[0];
                    } else if (d.status === "error") {
                        return reject(new Error("cobalt: " + ((d.error && d.error.code) || "error")));
                    } else {
                        return reject(new Error("cobalt returned '" + d.status + "', which this script doesn't handle"));
                    }
                    if (!item || !isCobaltUrl(item.url)) return reject(new Error("Refusing a file URL that is not from your cobalt server"));
                    var fn = item.filename ? String(item.filename).replace(/[\\/:*?"<>|]+/g, "_") : "";
                    resolve({ url: item.url, filename: fn });
                },
                onerror: function () { reject(new Error("Can't reach your cobalt server at " + COBALT_URL + " (is it running?)")); },
                ontimeout: function () { reject(new Error("cobalt timed out")); }
            });
        });
    }

    // ---------------------------------------------------------------
    // URL helpers
    // ---------------------------------------------------------------
    var ALLOWED_HOST = /(^|\.)(twimg\.com|fbcdn\.net|cdninstagram\.com|tiktokcdn[a-z-]*\.com|tiktok\.com|tiktokv\.com|akamaized\.net|redd\.it)$/i;
    var JUNK = /\/obj\/eden-|\/obj\/ies-|apk_new|avatar|profile_image|thumbnail|favicon|sprite|logo\.|\.(jpe?g|webp|png|gif|css|js|json|woff2?)(\?|$)/i;

    function normalize(raw) {
        if (!raw) return "";
        var u = String(raw)
            .replace(/\\u002F/gi, "/").replace(/\\u0026/gi, "&").replace(/\\u003D/gi, "=")
            .replace(/\\u003F/gi, "?").replace(/\\u0025/gi, "%").replace(/\\u003A/gi, ":")
            .replace(/\\\//g, "/").replace(/&amp;/g, "&");
        return /^https:\/\//i.test(u) ? u : "";
    }

    function pushCandidate(list, raw, score) {
        var u = normalize(raw);
        if (!u || JUNK.test(u)) return;
        try {
            if (!ALLOWED_HOST.test(new URL(u).hostname)) return;
        } catch (e) { return; }
        list.push({ url: u, score: score || 0 });
    }

    function scoreByUrl(u) {
        var s = 0;
        if (/hd|1080|720|high/i.test(u)) s += 40;
        if (/sd|360|low/i.test(u)) s -= 10;
        if (/\.mp4/i.test(u)) s += 15;
        if (/audio|\.m4a|\.mp3/i.test(u)) s -= 25;
        return s;
    }

    function pickBest(list) {
        var pool = list.filter(function (c) { return !/\.m3u8(\?|$)/i.test(c.url); });
        if (!pool.length) return null;
        pool.sort(function (a, b) { return b.score - a.score; });
        return pool[0];
    }

    // ---------------------------------------------------------------
    // Collectors
    // ---------------------------------------------------------------
    function collectFromVideoTags(list, scope) {
        var nodes = (scope || document).querySelectorAll("video");
        for (var i = 0; i < nodes.length; i++) {
            var v = nodes[i];
            var area = Math.min((v.videoWidth || 0) * (v.videoHeight || 0), 3840 * 2160) / 12000;
            pushCandidate(list, v.currentSrc || v.src, 60 + area);
            var sources = v.querySelectorAll("source");
            for (var j = 0; j < sources.length; j++) pushCandidate(list, sources[j].src, 55 + area);
        }
    }

    function collectMeta(list) {
        ["og:video:secure_url", "og:video:url", "og:video", "twitter:player:stream"].forEach(function (p) {
            var m = document.querySelector('meta[property="' + p + '"], meta[name="' + p + '"]');
            if (m && m.content) pushCandidate(list, m.content, 85);
        });
    }

    function collectByPatterns(list, text, patterns, base) {
        patterns.forEach(function (p) {
            p.re.lastIndex = 0;
            var m, guard = 0;
            while ((m = p.re.exec(text)) !== null && guard < 20) {
                guard++;
                pushCandidate(list, m[1], base + p.weight + scoreByUrl(m[1]));
            }
        });
    }

    var FB_PATTERNS = [
        { re: /"playable_url_quality_hd"\s*:\s*"([^"]+)"/g, weight: 50 },
        { re: /"browser_native_hd_url"\s*:\s*"([^"]+)"/g, weight: 48 },
        { re: /"playable_url"\s*:\s*"([^"]+)"/g, weight: 35 },
        { re: /"browser_native_sd_url"\s*:\s*"([^"]+)"/g, weight: 30 },
        { re: /hd_src\s*:\s*"([^"]+)"/g, weight: 45 },
        { re: /sd_src\s*:\s*"([^"]+)"/g, weight: 25 },
        { re: /"progressive_url"\s*:\s*"([^"]+)"/g, weight: 40 }
    ];
    var IG_PATTERNS = [
        { re: /"video_versions"\s*:\s*\[\s*\{[^}]*?"url"\s*:\s*"([^"]+)"/g, weight: 55 },
        { re: /"video_url"\s*:\s*"([^"]+)"/g, weight: 50 }
    ];

    // ---------------------------------------------------------------
    // Per-platform extraction
    // ---------------------------------------------------------------
    var titleHint = "";
    var nativeNote = ""; // why no direct file was found (shown in the panel)
    var pageSnippet = ""; // start of the last page tiktok returned, for the debug report
    var TT_FRAME_MS = 12000; // how long to wait for the hidden page fallback
    var ttFrame = null; // set when the hidden-page fallback is still available for this video

    function extractFacebook(videoEl) {
        var list = [];
        if (videoEl) collectFromVideoTags(list, videoEl.parentElement || document);
        if (!list.length) collectFromVideoTags(list, document);
        collectMeta(list);
        collectByPatterns(list, document.documentElement.innerHTML, FB_PATTERNS, 20);
        return pickBest(list);
    }

    function extractInstagram(videoEl) {
        var list = [];
        var onPostPage = /^\/(p|reel|reels|tv)\//.test(location.pathname);
        if (onPostPage) {
            var m = document.documentElement.innerHTML.match(/"video_versions"\s*:\s*\[\s*\{[^}]*?"url"\s*:\s*"([^"]+)"/);
            if (m) pushCandidate(list, m[1], 999);
        }
        if (videoEl) collectFromVideoTags(list, videoEl.closest("article") || document);
        if (!list.length) collectFromVideoTags(list, document);
        collectMeta(list);
        collectByPatterns(list, document.documentElement.innerHTML, IG_PATTERNS, 20);
        return pickBest(list);
    }

    function extractTikTok() {
        var list = [];
        collectMeta(list);
        collectFromVideoTags(list, document);
        // in the feed the data block belongs to some other video, so it is only used on a video page
        var onVideoPage = /\/video\/\d/.test(location.pathname);
        var scripts = onVideoPage ? document.querySelectorAll(
            'script[id="__UNIVERSAL_DATA_FOR_REHYDRATION__"], script[id="SIGI_STATE"], script[id="__NEXT_DATA__"]') : [];
        for (var i = 0; i < scripts.length; i++) {
            var raw = scripts[i].textContent || "";
            ["playAddr", "play_addr", "downloadAddr", "download_addr"].forEach(function (k, idx) {
                var m = raw.match(new RegExp('"' + k + '"\\s*:\\s*"([^"]+)"'));
                if (m) pushCandidate(list, m[1], 95 - idx * 3);
            });
        }
        return pickBest(list);
    }

    // TikTok: a page only carries the video it is about. In the feed, work out which video you are
    // hovering (its link /@user/video/<id>), load that video's page from tiktok.com (the site you are
    // on) and read its data block.
    // the author's @name if it can be found near the player; tiktok loads a video by its id anyway
    function tiktokHandle(el) {
        for (var n = el, d = 0; n && d < 12; d++, n = n.parentElement) {
            var a = n.querySelector && n.querySelector('a[href^="/@"]');
            var m = a && (a.getAttribute("href") || "").match(/^\/(@[^/?#]+)/);
            if (m) return m[1];
        }
        return "@i";
    }

    function tiktokRef(videoEl) {
        var l = location.pathname.match(/^\/@[^/]+\/video\/(\d{6,25})/);
        if (l) return { id: l[1], path: l[0] };
        // the feed wraps each player in <div id="xgwrapper-<n>-<video id>">
        var wrap = videoEl && videoEl.closest ? videoEl.closest('[id^="xgwrapper-"]') : null;
        var wm = wrap && wrap.id.match(/^xgwrapper-[^-]+-(\d{6,25})/);
        if (wm) return { id: wm[1], path: "/" + tiktokHandle(wrap) + "/video/" + wm[1] };
        var n = videoEl;
        for (var depth = 0; n && depth < 14; depth++, n = n.parentElement || (n.parentNode && n.parentNode.host)) {
            if (!n.querySelectorAll) continue;
            var links = n.querySelectorAll('a[href*="/video/"]'), ids = {}, first = null, count = 0;
            for (var i = 0; i < links.length; i++) {
                var m = (links[i].getAttribute("href") || "").match(/\/(@[^/?#]+)\/video\/(\d{6,25})/);
                if (!m || ids[m[2]]) continue;
                ids[m[2]] = 1;
                count++;
                if (!first) first = { id: m[2], path: "/" + m[1] + "/video/" + m[2] };
            }
            if (count === 1) return first;
            if (count > 1) return null; // this container holds several videos: can't tell which one
        }
        return null;
    }

    // find the video object for this id anywhere in a data block (feeds list several videos)
    function findItemById(root, id) {
        var stack = [root], seen = 0, want = String(id);
        while (stack.length && seen < 60000) {
            var o = stack.pop();
            seen++;
            if (!o || typeof o !== "object") continue;
            if (!Array.isArray(o) && String(o.id) === want && o.video && typeof o.video === "object") return o;
            var ks = Object.keys(o);
            for (var i = 0; i < ks.length; i++) {
                var c = o[ks[i]];
                if (c && typeof c === "object") stack.push(c);
            }
        }
        return null;
    }

    function tiktokRowsFromData(data, id) {
        var scope = data && data["__DEFAULT_SCOPE__"];
        var detail = scope && scope["webapp.video-detail"];
        var item = detail && detail.itemInfo && detail.itemInfo.itemStruct, differs = false;
        if (item && item.video && id && item.id && String(item.id) !== String(id)) { differs = true; item = null; }
        if ((!item || !item.video) && id) item = findItemById(data, id);
        if (!item || !item.video) {
            return { rows: [], note: differs ? "the page data was for a different video" : "the page had no video data (private, removed or region-locked?)" };
        }
        if (item.desc) titleHint = String(item.desc).slice(0, 80);
        var v = item.video, rows = [], seen = {};
        function add(label, u, height) {
            var list = [];
            pushCandidate(list, u, 0);
            if (!list.length || seen[list[0].url] || /\.m3u8(\?|$)/i.test(list[0].url)) return;
            seen[list[0].url] = 1;
            rows.push({ label: label, url: list[0].url, height: height || 0 });
        }
        (Array.isArray(v.bitrateInfo) ? v.bitrateInfo : []).slice()
            .sort(function (a, b) { return ((b && b.Bitrate) || 0) - ((a && a.Bitrate) || 0); })
            .forEach(function (b, i) {
                var pa = b && b.PlayAddr, urls = pa && pa.UrlList;
                if (urls && urls[0]) add(i === 0 ? "Best quality (MP4)" : (pa.Height ? pa.Height + "p MP4" : "Alt " + i + " (MP4)"), urls[0], pa.Height);
            });
        add("Play link (MP4)", v.playAddr);
        add("Download link (MP4)", v.downloadAddr);
        return { rows: rows, note: rows.length ? "" : "the video data had no usable link" };
    }

    // Last resort: load the video's page the way a normal visit does, in a hidden frame with scripts
    // switched off (so nothing plays and nothing runs), and read its data block.
    function tiktokViaFrame(path, id) {
        return new Promise(function (resolve) {
            var f = document.createElement("iframe");
            f.setAttribute("sandbox", "allow-same-origin");
            f.setAttribute("aria-hidden", "true");
            f.style.cssText = "position:fixed;left:-9999px;top:0;width:480px;height:800px;border:0;opacity:0;pointer-events:none";
            var done = false, poll = null, timer = null;
            function finish(rows, note) {
                if (done) return;
                done = true;
                clearInterval(poll);
                clearTimeout(timer);
                try { f.remove(); } catch (e) { /* already gone */ }
                resolve({ rows: rows, note: note });
            }
            poll = setInterval(function () {
                try {
                    var d = f.contentDocument;
                    var sc = d && d.getElementById("__UNIVERSAL_DATA_FOR_REHYDRATION__");
                    if (sc && sc.textContent) {
                        var parsed = tiktokRowsFromData(JSON.parse(sc.textContent), id);
                        finish(parsed.rows, parsed.note);
                    }
                } catch (e) { /* not loaded yet */ }
            }, 300);
            timer = setTimeout(function () { finish([], "the hidden page had no data block after " + Math.round(TT_FRAME_MS / 1000) + "s"); }, TT_FRAME_MS);
            f.src = location.origin + path;
            document.body.appendChild(f);
        });
    }

    async function getTikTokOptions(videoEl) {
        var ref = tiktokRef(videoEl);
        if (!ref) { nativeNote = "couldn't tell which video you're hovering"; return []; }

        // 1. the data already on this page (the feed lists the first few videos itself)
        var inPage = document.getElementById("__UNIVERSAL_DATA_FOR_REHYDRATION__");
        if (inPage) {
            try {
                var r0 = tiktokRowsFromData(JSON.parse(inPage.textContent), ref.id);
                if (r0.rows.length) return r0.rows;
            } catch (e) { /* fall through to loading the page */ }
        }

        // 2. load the video's page from tiktok.com
        var paths = [ref.path], alt = "/@i/video/" + ref.id, firstNote = "";
        if (paths[0] !== alt) paths.push(alt);
        function why(t) { if (!firstNote) firstNote = t; }
        for (var k = 0; k < paths.length; k++) {
            try {
                var res = await fetch(location.origin + paths[k], {
                    credentials: "same-origin",
                    headers: { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }
                });
                if (!res.ok) { why("tiktok answered " + res.status + " for video " + ref.id); continue; }
                var html = await res.text();
                var m = html.match(/<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
                if (m) {
                    var parsed = tiktokRowsFromData(JSON.parse(m[1]), ref.id);
                    if (parsed.rows.length) return parsed.rows;
                    why(parsed.note);
                    continue;
                }
                // no data block: maybe the links are in the raw page text
                var raw = [];
                var rx = /"(?:playAddr|downloadAddr)"\s*:\s*"(https:[^"]+)"/g, rm, guard = 0;
                while ((rm = rx.exec(html)) !== null && guard++ < 6) pushCandidate(raw, rm[1], 0);
                if (raw.length) return raw.map(function (c, i) { return { label: i === 0 ? "Play link (MP4)" : "Link " + (i + 1) + " (MP4)", url: c.url }; });
                var ct = res.headers && res.headers.get ? res.headers.get("content-type") : "";
                pageSnippet = html.replace(/\s+/g, " ").slice(0, 200);
                why("the video page had no data block (HTTP " + res.status + ", " + (ct || "unknown type") + ", " + html.length + " bytes" +
                    (res.redirected ? ", redirected to " + res.url : "") + ")");
            } catch (e) {
                why("couldn't load the video page (" + e.message + ")");
            }
        }

        // 3. hidden-page fallback is tried last, by the caller, after the quick methods
        nativeNote = firstNote;
        ttFrame = { path: ref.path, id: ref.id, firstNote: firstNote };
        return [];
    }

    function statusId(videoEl) {
        var article = videoEl && videoEl.closest("article");
        if (article) {
            var links = article.querySelectorAll('a[href*="/status/"]');
            for (var i = 0; i < links.length; i++) {
                var m = links[i].getAttribute("href").match(/\/status\/(\d{6,25})/);
                if (m) return m[1];
            }
        }
        var l = location.pathname.match(/\/status\/(\d{6,25})/);
        return l ? l[1] : null;
    }

    // X only streams HLS to its player; its own embed endpoint still lists the plain MP4 files.
    function twitterVariants(id) {
        return new Promise(function (resolve) {
            if (!id) return resolve([]);
            GM_xmlhttpRequest({
                method: "GET",
                url: "https://cdn.syndication.twimg.com/tweet-result?id=" + id + "&lang=en&token=x",
                timeout: 12000,
                onload: function (res) {
                    try {
                        var data = JSON.parse(res.responseText);
                        if (data.text) titleHint = String(data.text).slice(0, 80);
                        var out = [];
                        ((data.video && data.video.variants) || []).forEach(function (v) {
                            var list = [];
                            pushCandidate(list, v.src, 0);
                            if (!list.length || /\.m3u8(\?|$)/i.test(list[0].url)) return;
                            var d = list[0].url.match(/\/(\d{2,4})x(\d{2,4})\//);
                            out.push({ url: list[0].url, height: d ? parseInt(d[2], 10) : 0 });
                        });
                        out.sort(function (a, b) { return b.height - a.height; });
                        resolve(out);
                    } catch (e) { resolve([]); }
                },
                onerror: function () { resolve([]); },
                ontimeout: function () { resolve([]); }
            });
        });
    }

    async function getNativeOptions(videoEl) {
        titleHint = "";
        if (platform === "twitter") {
            var vs = await twitterVariants(statusId(videoEl));
            if (vs.length) {
                return vs.map(function (v) {
                    return { label: v.height ? v.height + "p MP4" : "MP4", url: v.url, height: v.height };
                });
            }
            var list = [];
            collectMeta(list);
            collectFromVideoTags(list, document);
            var b = pickBest(list);
            return b ? [{ label: "Best available", url: b.url }] : [];
        }
        var best = null;
        if (platform === "facebook") best = extractFacebook(videoEl);
        else if (platform === "instagram") best = extractInstagram(videoEl);
        else if (platform === "tiktok") {
            ttFrame = null;
            var trows = await getTikTokOptions(videoEl);
            if (trows.length) return trows;
            best = extractTikTok();
            if (!best && ttFrame) {
                var fr = await tiktokViaFrame(ttFrame.path, ttFrame.id);
                if (fr.rows.length) return fr.rows;
                nativeNote = ttFrame.firstNote + (fr.note ? "; " + fr.note : "");
            }
        }
        return best ? [{ label: "Best available", url: best.url }] : [];
    }

    // ---------------------------------------------------------------
    // Images and gifs
    // (x "gifs" are really mp4 files and go through the video path above; real .gif
    //  files are saved as .gif. Nothing is converted.)
    // ---------------------------------------------------------------
    var IMG_JUNK = /profile_images|avatar|emoji|hashflags|_thumb\/|sprite|favicon|logo\.|\/rsrc\.php|static\.xx\.fbcdn\.net/i;

    function imageEligible(img) {
        var src = img.currentSrc || img.src || "";
        if (!/^https:\/\//i.test(src) || IMG_JUNK.test(src)) return false;
        try { if (!ALLOWED_HOST.test(new URL(src).hostname)) return false; } catch (e) { return false; }
        return (img.naturalWidth || 0) >= 200 && (img.naturalHeight || 0) >= 200;
    }

    function largestFromSrcset(img) {
        var ss = img.getAttribute("srcset");
        if (!ss) return "";
        var best = "", bestN = -1;
        ss.split(/,\s+/).forEach(function (part) {
            var bits = part.trim().split(/\s+/);
            if (!bits[0]) return;
            var n = parseFloat(bits[1]) || 1;
            if (n > bestN) { bestN = n; best = bits[0]; }
        });
        return best;
    }

    function imageExt(u) {
        try {
            var url = new URL(u);
            var f = url.searchParams.get("format");
            if (f && /^(jpe?g|png|webp|gif)$/i.test(f)) return f.toLowerCase().replace("jpeg", "jpg");
            var m = url.pathname.match(/\.(jpe?g|png|webp|gif|avif)$/i);
            if (m) return m[1].toLowerCase().replace("jpeg", "jpg");
        } catch (e) { /* fall through */ }
        return "jpg";
    }

    // pbs.twimg.com serves the same picture at several sizes; name=orig is the untouched upload.
    function twitterImageRows(u) {
        var url = new URL(u);
        if (url.hostname !== "pbs.twimg.com" || url.pathname.indexOf("/media/") !== 0) return null;
        var m = url.pathname.match(/\.(jpe?g|png|webp)$/i);
        var fmt = url.searchParams.get("format") || (m ? m[1].toLowerCase().replace("jpeg", "jpg") : "jpg");
        var path = url.pathname.replace(/\.(jpe?g|png|webp)$/i, "");
        return [["orig", "image: original size"], ["large", "image: large"]].map(function (n) {
            return { label: n[1], url: "https://pbs.twimg.com" + path + "?format=" + fmt + "&name=" + n[0], ext: fmt };
        });
    }

    function getImageOptions(img) {
        titleHint = "";
        var u = "";
        try { u = new URL(largestFromSrcset(img) || img.currentSrc || img.src, location.href).href; } catch (e) { return []; }
        if (!/^https:\/\//i.test(u) || IMG_JUNK.test(u)) return [];
        try { if (!ALLOWED_HOST.test(new URL(u).hostname)) return []; } catch (e) { return []; }
        if (platform === "twitter") {
            var rows = twitterImageRows(u);
            if (rows) return rows;
        }
        var ext = imageExt(u);
        return [{ label: ext === "gif" ? "gif" : "image: best available", url: u, ext: ext }];
    }

    // ---------------------------------------------------------------
    // Reddit. The player streams through temporary blob links, so the post's own json
    // (reddit.com/.../post.json, same site you are on) is read instead. Reddit keeps video
    // and sound in two separate files on v.redd.it, so they are offered as two rows.
    // ---------------------------------------------------------------
    // every element at a screen point, including inside shadow roots (reddit's players live there)
    function deepStack(x, y) {
        var out = [];
        (function dive(root, depth) {
            if (depth > 6 || !root.elementsFromPoint) return;
            root.elementsFromPoint(x, y).forEach(function (e) {
                out.push(e);
                if (e.shadowRoot) dive(e.shadowRoot, depth + 1);
            });
        })(document, 0);
        return out;
    }

    function redditTargetAt(x, y) {
        var stack = deepStack(x, y), img = null;
        for (var i = 0; i < stack.length; i++) {
            var e = stack[i];
            if (!e.getBoundingClientRect) continue;
            var r = e.getBoundingClientRect();
            if (e.tagName === "VIDEO" && r.width > 80 && r.height > 80) return e;
            if (!img && e.tagName === "IMG" && r.width >= 150 && r.height >= 150 && imageEligible(e)) img = e;
        }
        return img;
    }

    function redditPermalink(el) {
        var p = "";
        for (var n = el; n && !p; n = n.parentNode || n.host) {
            if (!n.tagName) continue;
            if (n.tagName.toLowerCase() === "shreddit-post") p = n.getAttribute("permalink") || "";
            else if (n.classList && n.classList.contains("thing")) p = n.getAttribute("data-permalink") || "";
        }
        if (!p && /\/comments\//.test(location.pathname)) p = location.pathname;
        if (!p) return "";
        try { p = new URL(p, location.origin).pathname; } catch (e) { return ""; }
        return /\/comments\/[a-z0-9]+/i.test(p) ? p : "";
    }

    var REDDIT_MIME = { "image/jpg": "jpg", "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" };

    function redditSafe(u) {
        var url = normalize(u);
        try { return url && ALLOWED_HOST.test(new URL(url).hostname) ? url : ""; } catch (e) { return ""; }
    }

    function headOk(url) {
        return new Promise(function (resolve) {
            GM_xmlhttpRequest({
                method: "HEAD",
                url: url,
                timeout: 8000,
                onload: function (r) { resolve(r.status >= 200 && r.status < 300); },
                onerror: function () { resolve(false); },
                ontimeout: function () { resolve(false); }
            });
        });
    }

    // the sound file's name has changed over the years, so try the known ones
    async function redditAudioFor(videoUrl) {
        var base = videoUrl.replace(/DASH_[^/]*$/, "");
        if (base === videoUrl) return "";
        var names = ["DASH_AUDIO_128.mp4", "DASH_audio.mp4", "DASH_AUDIO_64.mp4"];
        for (var i = 0; i < names.length; i++) {
            if (await headOk(base + names[i])) return base + names[i];
        }
        return "";
    }

    async function getRedditOptions(videoEl) {
        titleHint = "";
        var permalink = redditPermalink(videoEl);
        if (!permalink) { nativeNote = "couldn't find this post's link"; return []; }
        var j;
        try {
            var res = await fetch(location.origin + permalink.replace(/\/+$/, "") + ".json?raw_json=1", { headers: { Accept: "application/json" } });
            if (!res.ok) { nativeNote = "reddit answered " + res.status; return []; }
            j = await res.json();
        } catch (e) { nativeNote = "couldn't read the post data"; return []; }
        var d = j && j[0] && j[0].data && j[0].data.children && j[0].data.children[0] && j[0].data.children[0].data;
        if (!d) return [];
        if (d.crosspost_parent_list && d.crosspost_parent_list[0]) d = d.crosspost_parent_list[0];
        if (d.title) titleHint = String(d.title).slice(0, 80);
        var rows = [];

        var rv = (d.secure_media && d.secure_media.reddit_video) || (d.media && d.media.reddit_video);
        if (rv && rv.fallback_url) {
            var v = redditSafe(String(rv.fallback_url).split("?")[0]);
            if (v) {
                var isGif = !!rv.is_gif;
                rows.push({
                    label: (rv.height ? rv.height + "p " : "") + (isGif ? "gif (mp4)" : "video (no sound)"),
                    url: v, ext: "mp4", noSound: !isGif
                });
                if (!isGif && rv.has_audio !== false) {
                    var a = await redditAudioFor(v);
                    if (a) rows.push({ label: "audio only", url: a, ext: "m4a" });
                }
            }
        }

        if (!rows.length && d.is_gallery && d.media_metadata) {
            var items = (d.gallery_data && d.gallery_data.items) ||
                Object.keys(d.media_metadata).map(function (id) { return { media_id: id }; });
            items.slice(0, 12).forEach(function (it, i) {
                var m = d.media_metadata[it.media_id];
                if (!m || (m.status && m.status !== "valid")) return;
                var tag = (i + 1) + " of " + items.length;
                if (m.e === "AnimatedImage" && m.s && (m.s.mp4 || m.s.gif)) {
                    var au = redditSafe(m.s.mp4 || m.s.gif);
                    if (au) rows.push({ label: "gif " + tag, url: au, ext: m.s.mp4 ? "mp4" : "gif" });
                } else {
                    var ext = REDDIT_MIME[m.m] || "jpg";
                    var iu = redditSafe("https://i.redd.it/" + it.media_id + "." + ext);
                    if (iu) rows.push({ label: "image " + tag, url: iu, ext: ext });
                }
            });
        }

        if (!rows.length) {
            var pu = redditSafe(d.url_overridden_by_dest || d.url);
            if (pu && /\.(jpe?g|png|gif|webp)(\?|$)/i.test(pu)) {
                var pe = imageExt(pu);
                rows.push({ label: pe === "gif" ? "gif" : "image: original", url: pu, ext: pe });
            }
        }
        return rows;
    }

    function pageUrlFor(videoEl) {
        if (platform === "reddit") {
            var pl = redditPermalink(videoEl);
            if (pl) return location.origin + pl;
        }
        if (platform === "twitter") {
            var id = statusId(videoEl);
            if (id) return "https://x.com/i/status/" + id;
        }
        return location.origin + location.pathname + location.search;
    }

    // layout report you can copy and paste to the developer when a file can't be found
    function debugInfo(videoEl) {
        var lines = ["rip-it debug", "page: " + location.href, "platform: " + platform, "reason: " + (nativeNote || "-")];
        var n = videoEl, depth = 0;
        for (; n && depth < 14; depth++, n = n.parentElement || (n.parentNode && n.parentNode.host)) {
            if (!n.tagName) continue;
            var attrs = [];
            for (var i = 0; i < n.attributes.length && attrs.length < 8; i++) {
                var a = n.attributes[i];
                if (/^(id|class|data-e2e|data-id|data-video-id|data-index|role|href|src)$/.test(a.name) || /\d{12,}/.test(a.value)) {
                    attrs.push(a.name + '="' + String(a.value).slice(0, 90) + '"');
                }
            }
            lines.push(new Array(depth + 1).join("  ") + "<" + n.tagName.toLowerCase() + (attrs.length ? " " + attrs.join(" ") : "") + ">");
        }
        try {
            var wr = document.querySelectorAll('[id^="xgwrapper-"]'), ids = [];
            for (var w = 0; w < wr.length && w < 5; w++) ids.push(wr[w].id);
            lines.push("player wrappers: " + (ids.join(", ") || "none"));
        } catch (e) { /* ignore */ }
        try {
            var h = document.getElementById("__UNIVERSAL_DATA_FOR_REHYDRATION__");
            var d = h && JSON.parse(h.textContent);
            var sc = d && (d["__DEFAULT_SCOPE__"] || d);
            lines.push("data scopes: " + (sc ? Object.keys(sc).map(function (k) {
                var v = sc[k];
                return k + (v && typeof v === "object" ? "{" + Object.keys(v).slice(0, 8).join(",") + "}" : "");
            }).join(" ") : "no data block"));
        } catch (e) { lines.push("data scopes: unreadable"); }
        if (pageSnippet) lines.push("page start: " + pageSnippet);
        return lines.join("\n");
    }

    // Direct page-derived links first; your cobalt server fills in what the page can't give
    // (all of YouTube, audio-only, and any video the page doesn't expose as a plain file).
    async function getOptions(videoEl) {
        nativeNote = "";
        pageSnippet = "";
        if (videoEl && videoEl.tagName === "IMG" && platform !== "reddit") return getImageOptions(videoEl);
        var opts = platform === "reddit" ? await getRedditOptions(videoEl) : await getNativeOptions(videoEl);
        var pageUrl = pageUrlFor(videoEl);
        var rows = [];
        var gifRows = [];
        var ezgifRow = null;
        if (platform === "twitter" && opts.length) {
            // convert the smallest mp4 that is still >= 320px tall (fast, and gifs get scaled down anyway)
            var src = opts[0];
            for (var gi = opts.length - 1; gi >= 0; gi--) {
                if (opts[gi].height >= 320) { src = opts[gi]; break; }
            }
            gifRows.push({ label: "gif (converted in your browser)", gif: { url: src.url } });
            // Second option, third party: only runs when you click. The mp4 link is copied and ezgif.com
            // opens; you paste it into its "enter direct video URL" box. ezgif sees that link.
            ezgifRow = {
                label: "gif via ezgif.com (third party)",
                web: "https://ezgif.com/video-to-gif",
                pageUrl: src.url,
                hint: "Video link copied. On ezgif, paste it into \"Or enter direct video URL\" (Ctrl+V), then convert."
            };
        }
        if (COBALT_URL) {
            if (!opts.length || opts.some(function (o) { return o.noSound; })) {
                [["Best quality", "max"], ["1080p", "1080"], ["720p", "720"], ["480p", "480"]].forEach(function (q) {
                    rows.push({ label: q[0] + " (via your cobalt)", cobalt: { pageUrl: pageUrl, params: { videoQuality: q[1] } } });
                });
            }
            rows.push({ label: "Audio only MP3 (via your cobalt)", cobalt: { pageUrl: pageUrl, params: { downloadMode: "audio", audioFormat: "mp3" } } });
        }
        if (ezgifRow) rows.push(ezgifRow);
        // Official cobalt.tools website: copies this page's link, opens the site, you paste and download.
        rows.push({ label: "YouTube / audio / other: cobalt.tools", web: "https://cobalt.tools/", pageUrl: pageUrl });
        var all = opts.concat(gifRows, rows);
        if (!opts.length && platform !== "youtube") {
            all.push({ label: "Copy debug info (to send to the developer)", debug: function () { return debugInfo(videoEl); } });
        }
        return all;
    }

    function resolveOpt(opt) {
        if (opt.url) return Promise.resolve({ url: opt.url, filename: "" });
        return cobaltResolve(opt.cobalt.pageUrl, opt.cobalt.params);
    }

    // ---------------------------------------------------------------
    // File name + download
    // ---------------------------------------------------------------
    function cleanTitle(raw) {
        return String(raw || "")
            .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF\uFFFD]/g, "")
            .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")
            .replace(/[\u2600-\u27BF\u2B00-\u2BFF\uFE0F]/g, "")
            .replace(/^\(\d+\)\s*/, "")
            .replace(/\s+/g, " ").trim();
    }

    function buildName(label, ext) {
        var cands = [titleHint];
        var og = document.querySelector('meta[property="og:title"]');
        if (og) cands.push(og.content);
        cands.push(document.title);
        var title = "";
        for (var i = 0; i < cands.length; i++) {
            var c = cleanTitle(cands[i]);
            if (c.length >= 3 && !/^(facebook|instagram|tiktok|twitter|x|watch|reels?)$/i.test(c)) { title = c; break; }
        }
        if (!title) title = platform + "_" + String(Date.now()).slice(-8);
        var base = title.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 70).trim() || "video";
        return base + "_" + label.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") + "." + (ext || "mp4");
    }

    // ---------------------------------------------------------------
    // mp4 -> gif, done entirely in your browser (no server, no library)
    // ---------------------------------------------------------------
    // phone-friendly limits: even width/height (video converters in chat apps need that),
    // and a cap on width x height x frames so galleries can decode the whole animation in memory
    var GIF_MAX_SIDE = 480, GIF_FPS = 10, GIF_MAX_SEC = 15, GIF_MAX_FRAMES = 150, GIF_MAX_PIXELS = 20000000;

    // <gif-encoder>
    var BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

    // fixed 6 x 7 x 6 colour cube (252 colours) so every frame shares one palette
    function gifPalette() {
        var p = new Uint8Array(768);
        for (var r = 0; r < 6; r++) for (var g = 0; g < 7; g++) for (var b = 0; b < 6; b++) {
            var i = (r * 42 + g * 6 + b) * 3;
            p[i] = r * 51; p[i + 1] = Math.round(g * 255 / 6); p[i + 2] = b * 51;
        }
        return p;
    }

    // rgba pixels -> palette indices, with a 4x4 ordered dither so gradients don't band
    function quantize(rgba, w, h) {
        var out = new Uint8Array(w * h);
        for (var y = 0; y < h; y++) {
            for (var x = 0; x < w; x++) {
                var o = y * w + x, p = o * 4, t = BAYER[(y & 3) * 4 + (x & 3)] / 16 - 0.5;
                var r = Math.round(Math.min(255, Math.max(0, rgba[p] + t * 51)) / 51);
                var g = Math.round(Math.min(255, Math.max(0, rgba[p + 1] + t * 42.5)) / 42.5);
                var b = Math.round(Math.min(255, Math.max(0, rgba[p + 2] + t * 51)) / 51);
                out[o] = r * 42 + g * 6 + b;
            }
        }
        return out;
    }

    function lzw(idx) {
        var out = [], cur = 0, shift = 0, size = 9, next = 258, table = new Map();
        function put(code) {
            cur |= code << shift;
            shift += size;
            while (shift >= 8) { out.push(cur & 255); cur >>>= 8; shift -= 8; }
        }
        put(256);
        var prefix = idx[0];
        for (var i = 1; i < idx.length; i++) {
            var k = idx[i], key = (prefix << 8) | k, code = table.get(key);
            if (code === undefined) {
                put(prefix);
                if (next === 4096) { put(256); table.clear(); next = 258; size = 9; }
                else { if (next >= (1 << size)) size++; table.set(key, next++); }
                prefix = k;
            } else {
                prefix = code;
            }
        }
        put(prefix);
        put(257);
        if (shift > 0) out.push(cur & 255);
        return out;
    }

    function gifBytes(frames, w, h, delayCs) {
        var parts = [];
        parts.push(new Uint8Array([71, 73, 70, 56, 57, 97, w & 255, w >> 8, h & 255, h >> 8, 0xF7, 0, 0]));
        parts.push(gifPalette());
        parts.push(new Uint8Array([0x21, 0xFF, 0x0B, 78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48, 3, 1, 0, 0, 0]));
        frames.forEach(function (f) {
            parts.push(new Uint8Array([0x21, 0xF9, 4, 0x04, delayCs & 255, delayCs >> 8, 0, 0]));
            parts.push(new Uint8Array([0x2C, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, 8]));
            var data = lzw(f);
            for (var i = 0; i < data.length; i += 255) {
                var chunk = data.slice(i, i + 255);
                parts.push(new Uint8Array([chunk.length]));
                parts.push(new Uint8Array(chunk));
            }
            parts.push(new Uint8Array([0]));
        });
        parts.push(new Uint8Array([0x3B]));
        return parts;
    }
    // </gif-encoder>

    function fetchBlob(url, onProgress) {
        // plain page request as a second try (twimg video files allow it from x.com)
        function viaPage() {
            return fetch(url, { credentials: "omit" }).then(function (r) {
                if (!r.ok) throw new Error("HTTP " + r.status);
                return r.blob();
            });
        }
        return new Promise(function (resolve, reject) {
            var why = "";
            function fail() {
                viaPage().then(resolve, function (e2) {
                    reject(new Error("couldn't fetch the video (" + why + "; second try: " + e2.message + ")"));
                });
            }
            GM_xmlhttpRequest({
                method: "GET",
                url: url,
                responseType: "blob",
                timeout: 120000,
                onprogress: function (p) { if (onProgress && p && p.total) onProgress(p.loaded / p.total); },
                onload: function (res) {
                    if (res.status >= 400) { why = "HTTP " + res.status; return fail(); }
                    if (res.response && res.response.size) resolve(res.response);
                    else { why = "empty reply"; fail(); }
                },
                onerror: function (e) { why = (e && (e.error || e.statusText)) || "blocked or network error"; fail(); },
                ontimeout: function () { why = "timed out"; fail(); }
            });
        });
    }

    function seekTo(v, t) {
        return new Promise(function (resolve) {
            if (Math.abs(v.currentTime - t) < 0.001) return resolve();
            var done = false;
            function finish() { if (!done) { done = true; v.removeEventListener("seeked", finish); resolve(); } }
            v.addEventListener("seeked", finish);
            setTimeout(finish, 4000);
            v.currentTime = t;
        });
    }

    async function convertToGif(url, onStatus) {
        var blob = await fetchBlob(url, function (f) { onStatus("Fetching video " + Math.round(f * 100) + "%"); });
        var objUrl = URL.createObjectURL(blob);
        var v = document.createElement("video");
        try {
            v.muted = true;
            v.playsInline = true;
            v.preload = "auto";
            await new Promise(function (resolve, reject) {
                v.onloadeddata = resolve;
                v.onerror = function () { reject(new Error("this browser can't decode the video")); };
                v.src = objUrl;
            });
            if (!isFinite(v.duration) || !v.videoWidth) throw new Error("couldn't read the video");
            var dur = Math.min(v.duration, GIF_MAX_SEC);
            var scale = Math.min(1, GIF_MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
            var w = Math.max(2, 2 * Math.floor((v.videoWidth * scale) / 2));
            var h = Math.max(2, 2 * Math.floor((v.videoHeight * scale) / 2));
            var n = Math.max(1, Math.min(GIF_MAX_FRAMES, Math.floor(dur * GIF_FPS), Math.floor(GIF_MAX_PIXELS / (w * h))));
            var delay = Math.max(2, Math.round(100 * dur / n));
            var canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            var ctx = canvas.getContext("2d", { willReadFrequently: true });
            var frames = [];
            for (var i = 0; i < n; i++) {
                onStatus("Converting " + Math.round((i / n) * 100) + "%");
                await seekTo(v, Math.min((i * dur) / n, Math.max(0, v.duration - 0.05)));
                ctx.drawImage(v, 0, 0, w, h);
                frames.push(quantize(ctx.getImageData(0, 0, w, h).data, w, h));
            }
            onStatus("Packing gif...");
            return new Blob(gifBytes(frames, w, h, delay), { type: "image/gif" });
        } finally {
            URL.revokeObjectURL(objUrl);
            v.removeAttribute("src");
            v.load();
        }
    }

    function saveBlob(blob, name) {
        var u = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = u;
        a.download = name;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
    }

    function saveFile(url, name, onProgress) {
        return new Promise(function (resolve, reject) {
            if (typeof GM_download !== "function") return reject(new Error("GM_download unavailable"));
            GM_download({
                url: url,
                name: name,
                saveAs: false,
                headers: { Referer: location.origin + "/" },
                onprogress: function (p) { if (onProgress && p) onProgress(p); },
                onload: function () { resolve(true); },
                onerror: function (e) { reject(new Error((e && (e.error || e.details)) || "Download failed")); },
                ontimeout: function () { reject(new Error("Download timed out")); }
            });
        });
    }

    // ---------------------------------------------------------------
    // UI (DOM APIs only, no innerHTML)
    // ---------------------------------------------------------------
    var css = [
        "#svd-btn{position:fixed;z-index:2147483640;width:40px;height:40px;border-radius:50%;display:none;align-items:center;justify-content:center;background:var(--svd-bg,#0f172a);color:var(--svd-fg,#f1f5f9);border:1px solid var(--svd-line,rgba(255,255,255,.3));cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.5)}",
        "#svd-btn:hover{background:var(--svd-accent,#2563eb);color:var(--svd-accent-fg,#fff)}",
        "#svd-btn svg{width:22px;height:22px;fill:currentColor;pointer-events:none}",
        "#svd-panel{position:fixed;right:20px;bottom:20px;z-index:2147483645;width:340px;max-width:calc(100vw - 40px);display:none;flex-direction:column;gap:8px;padding:14px;border-radius:14px;background:var(--svd-bg,#0f172a);color:var(--svd-fg,#f1f5f9);font:13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 12px 36px rgba(0,0,0,.6);border:1px solid var(--svd-line,rgba(255,255,255,.14))}",
        "#svd-panel .svd-head{display:flex;justify-content:space-between;align-items:center;font-weight:700}",
        "#svd-panel .svd-tools{display:flex;align-items:center;gap:6px}",
        "#svd-panel .svd-x,#svd-panel .svd-pal{background:none;border:none;color:var(--svd-muted,#94a3b8);cursor:pointer;padding:2px;display:flex;align-items:center}",
        "#svd-panel .svd-x{font-size:18px;line-height:1}",
        "#svd-panel .svd-x:hover,#svd-panel .svd-pal:hover{color:var(--svd-fg,#f1f5f9)}",
        "#svd-panel .svd-pal svg{width:18px;height:18px;fill:currentColor;pointer-events:none}",
        "#svd-panel .svd-row{display:flex;flex-direction:column;gap:6px;padding:8px 10px;background:var(--svd-row,rgba(30,41,59,.7));border-radius:8px}",
        "#svd-panel .svd-line{display:flex;justify-content:space-between;align-items:center;gap:8px}",
        "#svd-panel button.svd-b{background:var(--svd-accent,#2563eb);color:var(--svd-accent-fg,#fff);border:none;border-radius:6px;padding:5px 10px;cursor:pointer;font-size:12px}",
        "#svd-panel button.svd-c{background:var(--svd-chip,rgba(255,255,255,.1));color:var(--svd-fg,#f1f5f9)}",
        "#svd-panel .svd-note{color:var(--svd-muted,#94a3b8);font-size:12px}",
        "#svd-panel .svd-theme{display:none;flex-direction:column;gap:8px;padding:10px;border-radius:8px;background:var(--svd-row,rgba(30,41,59,.7))}",
        "#svd-panel .svd-trow{display:flex;align-items:center;gap:8px}",
        "#svd-panel .svd-trow label{flex:1}",
        "#svd-panel .svd-trow input[type=color]{width:34px;height:26px;padding:0;border:none;background:none;cursor:pointer}",
        "#svd-panel input.svd-hex{width:78px;padding:4px 6px;border-radius:6px;border:1px solid var(--svd-line,rgba(255,255,255,.22));background:transparent;color:inherit;font:12px ui-monospace,Consolas,monospace}",
        "#svd-panel input.svd-hex:focus{outline:2px solid var(--svd-accent,#2563eb);outline-offset:0}",
        "#svd-panel input.svd-hex.svd-bad,#svd-panel input.svd-hex.svd-bad:focus{border-color:#ef4444;outline:2px solid #ef4444}"
    ].join("\n");
    var styleEl = document.createElement("style");
    styleEl.textContent = css;
    (document.head || document.documentElement).appendChild(styleEl);

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    }

    var btn = el("div");
    btn.id = "svd-btn";
    btn.title = "rip-it: download";
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    var pth = document.createElementNS(ns, "path");
    pth.setAttribute("d", "M5 20h14v-2H5v2zM19 9h-4V3H9v6H5l7 7 7-7z");
    svg.appendChild(pth);
    btn.appendChild(svg);
    document.body.appendChild(btn);

    var panel = el("div");
    panel.id = "svd-panel";
    document.body.appendChild(panel);

    function closePanel() { panel.style.display = "none"; }

    // ---------------------------------------------------------------
    // Theme: accent colour + background colour (hex), saved in your userscript manager.
    // Text and button colours are picked automatically so they stay readable.
    // ---------------------------------------------------------------
    var THEME_KEY = "rip-it-theme";
    var THEME_DEFAULT = { accent: "#2563eb", bg: "#0f172a" };
    var theme = { accent: THEME_DEFAULT.accent, bg: THEME_DEFAULT.bg };
    var themeOpen = false;

    function parseHex(str) {
        var m = String(str || "").trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
        if (!m) return null;
        var h = m[1].toLowerCase();
        if (h.length === 3) h = h.replace(/./g, function (c) { return c + c; });
        return "#" + h;
    }
    function rgbOf(hex) {
        return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    }
    function lum(hex) {
        var c = rgbOf(hex).map(function (v) {
            v /= 255;
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    }
    function mixHex(a, b, t) {
        var x = rgbOf(a), y = rgbOf(b);
        return "#" + [0, 1, 2].map(function (i) {
            var v = Math.round(x[i] * (1 - t) + y[i] * t);
            return (v < 16 ? "0" : "") + v.toString(16);
        }).join("");
    }
    // white or near-black text, whichever contrasts more with this colour
    function readableOn(hex) { return lum(hex) < 0.179 ? "#ffffff" : "#0b0f19"; }

    function applyTheme() {
        var fg = readableOn(theme.bg);
        var vars = {
            "--svd-bg": theme.bg,
            "--svd-fg": fg,
            "--svd-muted": mixHex(fg, theme.bg, 0.4),
            "--svd-row": mixHex(theme.bg, fg, 0.08),
            "--svd-chip": mixHex(theme.bg, fg, 0.16),
            "--svd-line": mixHex(theme.bg, fg, 0.22),
            "--svd-accent": theme.accent,
            "--svd-accent-fg": readableOn(theme.accent)
        };
        [panel, btn].forEach(function (n) {
            Object.keys(vars).forEach(function (k) { n.style.setProperty(k, vars[k]); });
        });
    }

    function loadTheme() {
        var raw = null;
        try { raw = typeof GM_getValue === "function" ? GM_getValue(THEME_KEY, null) : localStorage.getItem(THEME_KEY); } catch (e) { raw = null; }
        try {
            var t = typeof raw === "string" ? JSON.parse(raw) : raw;
            var a = t && parseHex(t.accent), b = t && parseHex(t.bg);
            if (a) theme.accent = a;
            if (b) theme.bg = b;
        } catch (e) { /* keep defaults */ }
    }
    function saveTheme() {
        var raw = JSON.stringify(theme);
        try {
            if (typeof GM_setValue === "function") GM_setValue(THEME_KEY, raw);
            else localStorage.setItem(THEME_KEY, raw);
        } catch (e) { /* not saved, still applied for this page */ }
    }

    function themeField(label, key) {
        var row = el("div", "svd-trow");
        row.appendChild(el("label", null, label));
        var pick = el("input");
        pick.type = "color";
        pick.value = theme[key];
        var hex = el("input", "svd-hex");
        hex.type = "text";
        hex.value = theme[key];
        hex.maxLength = 7;
        hex.spellcheck = false;
        hex.setAttribute("aria-label", label + " hex code");
        // keep the site's own keyboard shortcuts from firing while you type
        ["keydown", "keypress", "keyup"].forEach(function (t) {
            hex.addEventListener(t, function (e) { e.stopPropagation(); });
        });
        function set(v) { theme[key] = v; pick.value = v; applyTheme(); saveTheme(); }
        hex.addEventListener("input", function () {
            var v = parseHex(hex.value);
            if (v) { hex.classList.remove("svd-bad"); set(v); } else hex.classList.add("svd-bad");
        });
        hex.addEventListener("blur", function () { hex.value = theme[key]; hex.classList.remove("svd-bad"); });
        pick.addEventListener("input", function () { hex.value = pick.value; hex.classList.remove("svd-bad"); set(pick.value); });
        row.appendChild(pick);
        row.appendChild(hex);
        row.sync = function () { pick.value = theme[key]; hex.value = theme[key]; hex.classList.remove("svd-bad"); };
        return row;
    }

    function buildThemeBox() {
        var box = el("div", "svd-theme");
        var a = themeField("Accent color", "accent");
        var b = themeField("Background", "bg");
        var foot = el("div", "svd-trow");
        foot.appendChild(el("span", "svd-note", "Hex like #ff5a5f. Saved for next time."));
        var reset = el("button", "svd-b svd-c", "Reset");
        reset.addEventListener("click", function () {
            theme.accent = THEME_DEFAULT.accent;
            theme.bg = THEME_DEFAULT.bg;
            applyTheme();
            saveTheme();
            a.sync();
            b.sync();
        });
        foot.appendChild(reset);
        box.appendChild(a);
        box.appendChild(b);
        box.appendChild(foot);
        box.style.display = themeOpen ? "flex" : "none";
        return box;
    }

    function paletteIcon() {
        var i = document.createElementNS(ns, "svg");
        i.setAttribute("viewBox", "0 0 24 24");
        var d = document.createElementNS(ns, "path");
        d.setAttribute("d", "M12 3a9 9 0 0 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.3c2.8 0 5-2.2 5-5 0-4.4-4-7.4-9.3-7.4zM6.5 12a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z");
        i.appendChild(d);
        return i;
    }

    loadTheme();
    applyTheme();

    function renderRow(opt) {
        var row = el("div", "svd-row");
        var line = el("div", "svd-line");
        line.appendChild(el("span", null, opt.label));
        var actions = el("span");
        var dl = el("button", "svd-b", "Download");
        var cp = el("button", "svd-b svd-c", "Copy link");
        cp.style.marginLeft = "6px";
        actions.appendChild(dl);
        actions.appendChild(cp);
        line.appendChild(actions);
        var status = el("div", "svd-note", "");
        row.appendChild(line);
        row.appendChild(status);

        if (opt.debug) {
            dl.textContent = "Copy";
            cp.style.display = "none";
            dl.addEventListener("click", function () {
                navigator.clipboard.writeText(opt.debug()).then(function () {
                    status.textContent = "Copied. It has the page address and layout, no cookies or logins. Paste it in the chat.";
                }).catch(function () { status.textContent = "Couldn't copy automatically."; });
            });
            return row;
        }

        if (opt.gif) {
            cp.style.display = "none";
            dl.addEventListener("click", function () {
                dl.disabled = true;
                status.textContent = "Starting...";
                convertToGif(opt.gif.url, function (t) { status.textContent = t; }).then(function (blob) {
                    saveBlob(blob, buildName("gif", "gif"));
                    status.textContent = "Saved (" + (blob.size / 1048576).toFixed(1) + " MB). Short clips only: max " + GIF_MAX_SEC + "s, " + GIF_MAX_SIDE + "px on the long side.";
                }).catch(function (err) {
                    status.textContent = "Failed: " + err.message;
                }).then(function () { dl.disabled = false; });
            });
            return row;
        }

        if (opt.web) {
            dl.textContent = "Open";
            cp.style.display = "none";
            dl.addEventListener("click", function () {
                navigator.clipboard.writeText(opt.pageUrl).then(function () {
                    status.textContent = opt.hint || "Link copied. Paste it (Ctrl+V) into cobalt.tools.";
                }).catch(function () {
                    status.textContent = "Couldn't copy automatically. Link: " + opt.pageUrl;
                });
                window.open(opt.web, "_blank", "noopener");
            });
            return row;
        }

        dl.addEventListener("click", function () {
            dl.disabled = true;
            status.textContent = opt.cobalt ? "Asking your cobalt server..." : "Starting download...";
            resolveOpt(opt).then(function (r) {
                status.textContent = "Downloading...";
                var name = r.filename || buildName(opt.label.replace(/\s*\(via.*$/, ""), opt.ext);
                return saveFile(r.url, name, function (p) {
                    if (p.total) status.textContent = Math.round((p.loaded / p.total) * 100) + "%";
                });
            }).then(function () {
                status.textContent = "Saved.";
                dl.disabled = false;
            }).catch(function (err) {
                dl.disabled = false;
                if (opt.url) {
                    status.textContent = "Browser download failed (" + err.message + "). Opening the file in a new tab instead.";
                    window.open(opt.url, "_blank", "noopener");
                } else {
                    status.textContent = "Failed: " + err.message;
                }
            });
        });
        cp.addEventListener("click", function () {
            resolveOpt(opt).then(function (r) {
                return navigator.clipboard.writeText(r.url);
            }).then(function () {
                cp.textContent = "Copied";
                setTimeout(function () { cp.textContent = "Copy link"; }, 1500);
            }).catch(function (err) {
                status.textContent = "Failed: " + err.message;
            });
        });
        return row;
    }

    async function openPanel(videoEl) {
        panel.textContent = "";
        var head = el("div", "svd-head");
        head.appendChild(el("span", null, "rip-it"));
        var tools = el("span", "svd-tools");
        var pal = el("button", "svd-pal");
        pal.title = "Theme colors";
        pal.setAttribute("aria-label", "Theme colors");
        pal.appendChild(paletteIcon());
        var themeBox = buildThemeBox();
        pal.addEventListener("click", function () {
            themeOpen = !themeOpen;
            themeBox.style.display = themeOpen ? "flex" : "none";
        });
        var x = el("button", "svd-x", "\u00D7");
        x.addEventListener("click", closePanel);
        tools.appendChild(pal);
        tools.appendChild(x);
        head.appendChild(tools);
        panel.appendChild(head);
        panel.appendChild(themeBox);
        var msg = el("div", "svd-note", "Looking for the file...");
        panel.appendChild(msg);
        panel.style.display = "flex";

        var opts = [];
        try { opts = await getOptions(videoEl); } catch (e) { opts = []; }
        msg.remove();
        if (!opts.some(function (o) { return o.url || o.gif; })) {
            panel.appendChild(el("div", "svd-note", "No direct file found" + (nativeNote ? " (" + nativeNote + ")" : "") + ". Try the options below, or yt-dlp."));
        }
        if (!opts.length) {
            panel.appendChild(el("div", "svd-note",
                "No direct file found. This probably streams in a format that can't be saved this way " +
                "(or is private). Try yt-dlp for this one."));
            return;
        }
        opts.forEach(function (o) { panel.appendChild(renderRow(o)); });
        if (opts.some(function (o) { return o.noSound; })) {
            panel.appendChild(el("div", "svd-note", "Reddit keeps video and sound in separate files, so the video row has no sound. Use the audio row for the sound, or cobalt for one file with both."));
        }
        panel.appendChild(el("div", "svd-note", "Direct rows come from the site's own CDN; \"via your cobalt\" rows go through your own server only."));
    }

    // ---------------------------------------------------------------
    // Hover detection
    // ---------------------------------------------------------------
    var activeVideo = null, mx = -1, my = -1, ticking = false;

    function positionButton() {
        if (document.fullscreenElement || !activeVideo) { btn.style.display = "none"; return; }
        var r = activeVideo.getBoundingClientRect();
        var left = Math.min(Math.max(5, r.left + r.width / 2 - 20), window.innerWidth - 45);
        var top = Math.min(Math.max(5, r.top + 15), window.innerHeight - 45);
        btn.style.left = left + "px";
        btn.style.top = top + "px";
        btn.style.display = "flex";
    }

    function checkHover() {
        ticking = false;
        if (document.fullscreenElement) { btn.style.display = "none"; return; }
        var b = btn.getBoundingClientRect();
        if (btn.style.display === "flex" && mx >= b.left && mx <= b.right && my >= b.top && my <= b.bottom) return;
        var found = null;
        var vids = document.querySelectorAll("video");
        for (var i = 0; i < vids.length; i++) {
            var r = vids[i].getBoundingClientRect();
            if (mx >= r.left && mx <= r.right && my >= r.top && my <= r.bottom && r.width > 80 && r.height > 80) {
                found = vids[i];
                break;
            }
        }
        if (!found && platform === "reddit") found = redditTargetAt(mx, my);
        if (!found) {
            // no video under the cursor: look for a large picture (smallest match wins)
            var imgs = document.querySelectorAll("img");
            var bestArea = Infinity;
            for (var k = 0; k < imgs.length; k++) {
                var ir = imgs[k].getBoundingClientRect();
                if (mx >= ir.left && mx <= ir.right && my >= ir.top && my <= ir.bottom && ir.width >= 150 && ir.height >= 150) {
                    var area = ir.width * ir.height;
                    if (area < bestArea && imageEligible(imgs[k])) { bestArea = area; found = imgs[k]; }
                }
            }
        }
        activeVideo = found;
        positionButton();
    }

    window.addEventListener("mousemove", function (e) {
        mx = e.clientX; my = e.clientY;
        if (!ticking) { ticking = true; requestAnimationFrame(checkHover); }
    }, true);

    window.addEventListener("scroll", function () {
        if (activeVideo) positionButton();
    }, { passive: true, capture: true });

    btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        openPanel(activeVideo);
    });
})();
