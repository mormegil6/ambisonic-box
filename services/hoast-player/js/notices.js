// The permanent Privacy section and the guest-stream panels: the notices
// that address a person, in English or Polish. This file loads before the
// player bundle and needs nothing from it, so the notices render even when
// the bundle fails to load or throws (player.js starts by constructing the
// player).
//
// Built-in text. Like GN_DEFAULT, every sentence describes what this
// stack does, and the numbers come from the running config. A
// deployment adds what only it knows through brand.json "privacy":
// controller (replaces the first paragraph: who runs it and how to
// reach them), recipients (the host, CDN or anyone else its traffic
// passes through) and authority (appended to the complaint sentence),
// each {en, pl}. watchDays is used when the host declares how long it
// keeps the container logs (LOG_RETENTION_DAYS), watchSize otherwise.
// The guest paragraphs, alerts included, appear only where the guest
// endpoint is enabled, the alerts one only where alerts are set up.
// The right to object is its own paragraph (GDPR Art. 21(4)). required
// answers Art. 13(2)(e): whether the data must be given, and what
// happens if it is not; requiredGuest adds the sender's side where
// the guest endpoint is enabled.
var PRIVACY_DEFAULT = {
    en: {
        title: 'Privacy',
        controller: 'The operator of this server runs this service and is the controller of the personal data described here.',
        watchDays: 'When you watch, your browser\'s requests reach the server with your IP address. The server writes each request to its log with the time, the address requested and, where the network in front of the server supplies it, your country, and keeps the log for {LOG_DAYS} days, to run the service and protect it against abuse.',
        watchSize: 'When you watch, your browser\'s requests reach the server with your IP address. The server writes each request to its log with the time, the address requested and, where the network in front of the server supplies it, your country. The log is kept, to run the service and protect it against abuse, until newer entries replace it once it reaches a fixed size.',
        counts: 'From the log the server counts viewers per country, and those counts keep no address. To count how many listeners\' spatial sound started, it also keeps a scrambled form of each address for one day; the scrambling can be reversed, so this too is personal data.',
        browser: 'The page keeps a few settings in your browser and sends none of them anywhere: the language and the colour theme you chose, whether loudness normalisation is off, the headset model if you pick one on a phone, and, on the VOD page, the connection speed last measured, which sets the starting picture quality next time.',
        guest: 'If you broadcast to the open test endpoint, the server records your IP address, the stream name you choose and the times of your session, to run and moderate the endpoint, and keeps them for {RETENTION_DAYS} days. After that the record keeps only the network part of the address (the first three numbers of an IPv4 address, the first three groups of an IPv6 address), the first and last character of the stream name, your country, and the session\'s start, length and end reason. That remainder is pseudonymised, not anonymous, and is kept without a time limit as statistics about the service. An address that misuses the endpoint can be blocked for up to {BAN_DAYS} days.',
        report: 'If you report a stream, your IP address is recorded with the report, so that the report button cannot be abused, under the same {RETENTION_DAYS}-day rule.',
        alerts: 'The operator is told about guest sessions and reports through an external messaging service. In those messages an address appears only as its network part and a stream name only as its first and last character.',
        basis: 'The legal basis is the controller\'s legitimate interest in running the service, keeping it secure and moderating what is broadcast on it (Art. 6(1)(f) GDPR).',
        required: 'Giving this data is not required by law or by a contract, but the service cannot work without it: the server cannot send the stream to a browser without its address.',
        requiredGuest: 'Giving this data is not required by law or by a contract, but the service cannot work without it: the server cannot send the stream to a browser without its address, or receive a broadcast without the sender\'s address and stream name.',
        object: 'You have the right to object at any time, on grounds relating to your particular situation, to the processing of your data based on that legitimate interest.',
        rights: 'You can ask the controller for access to your data, for its correction or erasure, or for its processing to be restricted. You also have the right to lodge a complaint with a data protection supervisory authority.'
    },
    pl: {
        title: 'Prywatno\u015b\u0107',
        controller: 'Us\u0142ug\u0119 prowadzi operator tego serwera, kt\u00f3ry jest administratorem opisanych tu danych osobowych.',
        watchDays: 'Gdy ogl\u0105dasz transmisj\u0119, Twoja przegl\u0105darka wysy\u0142a do serwera \u017c\u0105dania, a wraz z nimi Tw\u00f3j adres IP. Serwer zapisuje ka\u017cde \u017c\u0105danie w dzienniku wraz z czasem, adresem \u017c\u0105danego zasobu oraz, je\u015bli przekazuje go sie\u0107 przed serwerem, Twoim krajem, i przechowuje dziennik przez {LOG_DAYS} dni w celu prowadzenia us\u0142ugi i ochrony przed nadu\u017cyciami.',
        watchSize: 'Gdy ogl\u0105dasz transmisj\u0119, Twoja przegl\u0105darka wysy\u0142a do serwera \u017c\u0105dania, a wraz z nimi Tw\u00f3j adres IP. Serwer zapisuje ka\u017cde \u017c\u0105danie w dzienniku wraz z czasem, adresem \u017c\u0105danego zasobu oraz, je\u015bli przekazuje go sie\u0107 przed serwerem, Twoim krajem. Dziennik jest przechowywany w celu prowadzenia us\u0142ugi i ochrony przed nadu\u017cyciami, dop\u00f3ki po osi\u0105gni\u0119ciu ustalonego rozmiaru nie zast\u0105pi\u0105 go nowsze wpisy.',
        counts: 'Na podstawie dziennika serwer liczy widz\u00f3w w poszczeg\u00f3lnych krajach; te liczby nie zawieraj\u0105 \u017cadnych adres\u00f3w. Aby policzy\u0107, u ilu s\u0142uchaczy uruchomi\u0142 si\u0119 d\u017awi\u0119k przestrzenny, przez jeden dzie\u0144 przechowuje te\u017c przekszta\u0142con\u0105 posta\u0107 ka\u017cdego adresu. To przekszta\u0142cenie da si\u0119 odwr\u00f3ci\u0107, wi\u0119c tak\u017ce s\u0105 to dane osobowe.',
        browser: 'Strona przechowuje w Twojej przegl\u0105darce kilka ustawie\u0144 i nigdzie ich nie wysy\u0142a: wybrany j\u0119zyk i motyw kolorystyczny, to, czy normalizacja g\u0142o\u015bno\u015bci jest wy\u0142\u0105czona, model gogli, je\u015bli wybierzesz go na telefonie, oraz, na stronie VOD, ostatnio zmierzon\u0105 szybko\u015b\u0107 po\u0142\u0105czenia, od kt\u00f3rej zale\u017cy pocz\u0105tkowa jako\u015b\u0107 obrazu przy nast\u0119pnej wizycie.',
        guest: 'Je\u015bli nadajesz na otwarty punkt testowy, serwer zapisuje Tw\u00f3j adres IP, wybran\u0105 nazw\u0119 transmisji i czas sesji w celu obs\u0142ugi i moderacji punktu, i przechowuje je przez {RETENTION_DAYS} dni. Po tym czasie w zapisie zostaje tylko cz\u0119\u015b\u0107 sieciowa adresu (pierwsze trzy liczby adresu IPv4, pierwsze trzy grupy adresu IPv6), pierwszy i ostatni znak nazwy transmisji, kraj oraz pocz\u0105tek, d\u0142ugo\u015b\u0107 i pow\u00f3d zako\u0144czenia sesji. Te pozosta\u0142e dane s\u0105 spseudonimizowane, a nie zanonimizowane, i s\u0105 przechowywane bez ograniczenia czasowego jako statystyka us\u0142ugi. Adres, z kt\u00f3rego nadu\u017cyto punktu, mo\u017ce zosta\u0107 zablokowany na okres do {BAN_DAYS} dni.',
        report: 'Je\u015bli zg\u0142osisz transmisj\u0119, Tw\u00f3j adres IP zostanie zapisany wraz ze zg\u0142oszeniem, aby nie mo\u017cna by\u0142o nadu\u017cywa\u0107 przycisku zg\u0142osze\u0144, i podlega tej samej zasadzie {RETENTION_DAYS} dni.',
        alerts: 'Operator otrzymuje powiadomienia o sesjach go\u015bci i zg\u0142oszeniach przez zewn\u0119trzny komunikator. W tych wiadomo\u015bciach adres pojawia si\u0119 tylko jako jego cz\u0119\u015b\u0107 sieciowa, a nazwa transmisji tylko jako jej pierwszy i ostatni znak.',
        basis: 'Podstaw\u0105 przetwarzania jest prawnie uzasadniony interes administratora: prowadzenie us\u0142ugi, dbanie o jej bezpiecze\u0144stwo i moderowanie nadawanych tre\u015bci (art. 6 ust. 1 lit. f RODO).',
        required: 'Podanie tych danych nie jest wymogiem ustawowym ani umownym, ale bez nich us\u0142uga nie mo\u017ce dzia\u0142a\u0107: serwer nie mo\u017ce wys\u0142a\u0107 transmisji do przegl\u0105darki bez jej adresu.',
        requiredGuest: 'Podanie tych danych nie jest wymogiem ustawowym ani umownym, ale bez nich us\u0142uga nie mo\u017ce dzia\u0142a\u0107: serwer nie mo\u017ce wys\u0142a\u0107 transmisji do przegl\u0105darki bez jej adresu ani odebra\u0107 transmisji bez adresu nadawcy i nazwy transmisji.',
        object: 'Masz prawo w ka\u017cdej chwili wnie\u015b\u0107 sprzeciw wobec przetwarzania Twoich danych na podstawie tego prawnie uzasadnionego interesu, z przyczyn zwi\u0105zanych z Twoj\u0105 szczeg\u00f3ln\u0105 sytuacj\u0105.',
        rights: 'Mo\u017cesz za\u017c\u0105da\u0107 od administratora dost\u0119pu do swoich danych, ich sprostowania lub usuni\u0119cia albo ograniczenia ich przetwarzania. Przys\u0142uguje Ci te\u017c prawo wniesienia skargi do organu nadzorczego ds. ochrony danych osobowych.'
    }
};

// Language of the notices: one at a time, English default, choice
// kept per browser. Shared with the guest notices below.
function gnLang() {
    var l = null;
    try { l = localStorage.getItem('gnLang'); } catch (e) {}
    return l === 'pl' ? 'pl' : 'en';
}

// Rendered from PRIVACY_DEFAULT, the deployment's brand.json "privacy"
// fields and one /api/live answer (retention, log and ban days,
// whether the guest endpoint and alerts are on). Until that answer
// arrives the defaults stand in.
var PV_LIVE = null;
function renderPrivacy() {
    var box = document.getElementById('privacyText');
    if (!box) return;
    var lang = gnLang();
    var t = PRIVACY_DEFAULT[lang];
    // Set by the brand.json callback, which runs whichever of the two
    // answers first and calls this function again.
    var bp = window.__PRIVACY_BRAND__ || {};
    var pv = (PV_LIVE && PV_LIVE.privacy) || {};
    var ep = (PV_LIVE && PV_LIVE.endpoint) || {};
    var v = { RETENTION_DAYS: pv.retention_days || 30,
              BAN_DAYS: ep.ban_days || pv.retention_days || 30,
              LOG_DAYS: pv.log_days };
    function subst(x) {
        return (x || '').replace(/\{(RETENTION_DAYS|BAN_DAYS|LOG_DAYS)\}/g, function (_, k) { return v[k]; });
    }
    function pick(o) { return o ? (o[lang] || o.en || '') : ''; }
    var paras = [pick(bp.controller) || t.controller,
                 pv.log_days ? t.watchDays : t.watchSize, t.counts, t.browser];
    var guestOn = ep.state && ep.state !== 'off';
    if (guestOn) {
        paras.push(t.guest, t.report);
        if (pv.telegram) paras.push(t.alerts);
    }
    if (pick(bp.recipients)) paras.push(pick(bp.recipients));
    paras.push(t.basis, guestOn ? t.requiredGuest : t.required, t.object, t.rights + (pick(bp.authority) ? ' ' + pick(bp.authority) : ''));
    box.textContent = '';
    paras.forEach(function (block) {
        var p = document.createElement('p');
        var text = subst(block);
        var re = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, last = 0, m;
        while ((m = re.exec(text))) {
            p.appendChild(document.createTextNode(text.slice(last, m.index)));
            var a = document.createElement('a');
            a.href = 'mailto:' + m[0]; a.textContent = m[0];
            p.appendChild(a);
            last = m.index + m[0].length;
        }
        p.appendChild(document.createTextNode(text.slice(last)));
        box.appendChild(p);
    });
    var title = document.getElementById('privacyTitle');
    if (title) title.textContent = t.title;
    var link = document.getElementById('privacyLink');
    if (link) link.textContent = t.title;
    ['En', 'Pl'].forEach(function (k) {
        var b = document.getElementById('pvLang' + k);
        if (b) b.classList.toggle('on', lang === k.toLowerCase());
    });
}
(function () {
    var d = document.getElementById('privacy');
    // Opened, not just scrolled to, when reached by its own link or
    // by a URL ending in #privacy (the address to give senders).
    function openIfAsked() { if (d && location.hash === '#privacy') d.open = true; }
    openIfAsked();
    window.addEventListener('hashchange', openIfAsked);
    var link = document.getElementById('privacyLink');
    if (link) link.addEventListener('click', function () { if (d) d.open = true; });
    ['En', 'Pl'].forEach(function (k) {
        var b = document.getElementById('pvLang' + k);
        if (!b) return;
        b.addEventListener('click', function (ev) {
            ev.preventDefault(); ev.stopPropagation();
            try { localStorage.setItem('gnLang', k.toLowerCase()); } catch (e) {}
            renderPrivacy();
            renderGuestNotice(window.__LAST_EP__);
            renderGuestEndReason(window.__LAST_EP__);
        });
    });
    renderPrivacy();
    // The answer the page asked for once at load (shared.js)
    LIVE_AT_START
        .then(function (p) { PV_LIVE = p; renderPrivacy(); })
        .catch(function () {});
})();

// Guest-stream notice, shown ONLY while a guest session holds the
// endpoint (live/handover/grace). Text comes from brand.json
// (guestDisclaimer: {en:{short,full}, pl:{short,full}}; overrides the
// built-in GN_DEFAULT wholesale when present, see renderGuestNotice
// design). affiliationNotice is a reserved slot, empty until agreed.
// All insertion is textContent.
function renderGuestNotice(ep) {
    window.__LAST_EP__ = ep;
    var box = document.getElementById('guestNotice');
    if (!box) return;
    var gb = window.__GUEST_BRAND__;
    var active = ep && (ep.state === 'live' || ep.state === 'handover' || ep.state === 'grace');
    if (!active) { box.hidden = true; return; }
    var d = (gb && gb.d) || GN_DEFAULT;
    var lang = gnLang();
    var t = d[lang] || d.en || {};
    // The disclaimer's numeric claims ({MAX_H}, {RETENTION_DAYS},
    // {BAN_DAYS}) interpolate from the running config via /api/live,
    // so the prose can never drift from what the arbiter enforces.
    // Fallbacks cover a mixed-version deploy window only.
    function subst(t) {
        if (!t) return '';
        var v = { MAX_H: (ep && ep.max_h) || 3,
                  RETENTION_DAYS: (ep && ep.retention_days) || 30,
                  BAN_DAYS: (ep && ep.ban_days) || 30 };
        return t.replace(/\{(MAX_H|RETENTION_DAYS|BAN_DAYS)\}/g,
                         function (_, k) { return v[k]; });
    }
    var badge = document.getElementById('guestNoticeBadge');
    if (badge) badge.textContent = subst(t.short);
    var ff = document.getElementById('guestNoticeFull');
    if (ff) {
        // one real <p> per blank-line-separated block (normal
        // paragraph rhythm instead of pre-line gaps), emails as
        // mailto links built from text nodes; still no innerHTML
        ff.textContent = '';
        subst(t.full).split(/\n{2,}/).forEach(function (block) {
            if (!block.trim()) return;
            var p = document.createElement('p');
            var re = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, last = 0, m;
            while ((m = re.exec(block))) {
                p.appendChild(document.createTextNode(block.slice(last, m.index)));
                var a = document.createElement('a');
                a.href = 'mailto:' + m[0]; a.textContent = m[0];
                p.appendChild(a);
                last = m.index + m[0].length;
            }
            p.appendChild(document.createTextNode(block.slice(last)));
            ff.appendChild(p);
        });
    }
    ['En', 'Pl'].forEach(function (k) {
        var b = document.getElementById('gnLang' + k);
        if (b) b.classList.toggle('on', lang === k.toLowerCase());
    });
    var af = document.getElementById('guestNoticeAffil');
    // gb is optional: brand.json is a deployment file and 404s on a
    // vanilla stack, which is exactly when GN_DEFAULT is used instead.
    // Unguarded, a guest going live without branding threw here, the
    // throw propagated out of the /api/live .then, and the .catch
    // reported it to the visitor as "the server status service is not
    // responding", leaving the player unusable for the whole session
    // it was meant to show.
    var affil = (gb && gb.a) || '';
    if (af) { af.textContent = affil; af.hidden = !affil; }
    var rb = document.getElementById('guestReportBtn');
    if (rb) {
        if (!rb.dataset.state) rb.textContent = lang === 'pl' ? 'Zg\u0142o\u015b transmisj\u0119' : 'Report this stream';
        rb.hidden = false;
    }
    box.hidden = false;
}

// Why the last session ended, shown while the endpoint is free again
// (surfaced by telemetry for ~10 minutes; mechanical text, EN+PL)
function renderGuestEndReason(ep) {
    var box = document.getElementById('guestEndReason');
    if (!box) return;
    // Was gated on the reason containing 'playable output', which is
    // the RTMP stall path's wording. The SRT gateway refuses a wrong
    // layout outright, seconds in and with a quite different sentence,
    // and that case was therefore never shown at all: the pusher saw a
    // bare I/O error and this panel stayed hidden. Show whatever reason
    // arrives, and quote it, since the specific numbers ("1 track x 2
    // ch") are what tell someone what to change.
    var show = ep && ep.state === 'free' && ep.last_end_reason;
    if (!show) { box.hidden = true; return; }
    // ONE language, chosen the same way as the guest notice above,
    // rather than both joined by a slash. Quoting the reason inside
    // each language printed the same "0 track(s) x 0 ch" twice in one
    // paragraph, which buried the part that tells the pusher what to
    // change. The reason itself stays verbatim: those numbers are the
    // diagnosis, and translating them would only obscure them.
    var reason = ep.last_end_reason;
    // Telemetry sends a short code beside the English reason
    // (last_end_code: collect.py _end_code and GATEWAY_END_CODES), and
    // the sentence here is chosen by the code, so rewording a reason on
    // the server never changes what this page says. A reason without a
    // code, or with one this page does not know, is shown as it came,
    // with no advice. The codes mean two quite different things. Some
    // are a REFUSAL, where the channel guidance is the whole point.
    // Others are an ordinary ending: a stream that ran to its end and
    // was not resumed is grace_expired, which is bookkeeping, not a
    // diagnosis. Telling that pusher what channel counts are required
    // reads as if they did something wrong when they did not, so the
    // guidance is attached only to the codes it actually explains.
    var pl = gnLang() === 'pl';
    function classify(code, args, r) {
        r = r || '';
        function tracksPl(t) {
            var u = t % 10, d100 = t % 100;
            return t === 1 ? '\u015bcie\u017cka'
                 : (u >= 2 && u <= 4 && (d100 < 12 || d100 > 14)) ? '\u015bcie\u017cki'
                 : '\u015bcie\u017cek';
        }
        if (code === 'audio_layout' && args) {
            var t = +args.tracks, ch = +args.channels;
            return { audio: true, text: pl
                ? 'nieodtwarzalny d\u017awi\u0119k: ' + t + ' ' + tracksPl(t) + ' x ' + ch + ' ch; oczekiwano 4x4 lub 1x4'
                : 'unusable audio: ' + t + ' track(s) x ' + ch + ' ch; expected 4x4 or 1x4' };
        }
        // The gateway only suspects a mid-stream join, so the sentence
        // keeps it a guess.
        if (code === 'channels_unresolved' && args) {
            var n = +args.tracks;
            return { audio: true, text: pl
                ? n + ' ' + tracksPl(n) + ' d\u017awi\u0119ku, ale nie uda\u0142o si\u0119 ustali\u0107 liczby kana\u0142\u00f3w, by\u0107 mo\u017ce z powodu po\u0142\u0105czenia w \u015brodku strumienia. Uruchom koder ponownie i po\u0142\u0105cz si\u0119 jeszcze raz'
                : n + ' audio track(s), but their channel count was never found, perhaps because the connection joined mid-stream. Restart the encoder and connect again' };
        }
        if (code === 'no_output') return { audio: true, text: pl
            ? 'nie wygenerowa\u0142 odtwarzalnego strumienia'
            : 'it produced no playable output' };
        if (code === 'grace_expired') {
            // Duration from the arbiter's own config, not a number typed
            // into prose: GUEST_GRACE_S is tunable and a hardcoded "2
            // minutes" would quietly start lying the day it changes.
            var gs = (ep && ep.grace_s) || 0;
            var dur = !gs ? '' : (gs % 60 === 0 ? ' (' + (gs / 60) + ' min)' : ' (' + gs + ' s)');
            // full: this reason IS the sentence. Wedging it after "The
            // last test stream ended:" said "ended" twice in a row.
            return { audio: false, full: true, text: pl
                ? 'Ostatni strumie\u0144 testowy najwyra\u017aniej si\u0119 zako\u0144czy\u0142, a czas na ponowne po\u0142\u0105czenie' + dur + ' up\u0142yn\u0105\u0142.'
                : 'The last test stream appears to have ended, and the reconnection window' + dur + ' has closed.' };
        }
        // A refused projection: the reason names the value and the
        // valid ones, which is the whole diagnosis, so it stays
        // verbatim in both languages under a "refused" lead.
        if (code === 'projection') return { audio: false, refused: true, text: r };
        if (code === 'operator_kill') return { audio: false, text: pl
            ? 'zosta\u0142 zatrzymany przez operatora'
            : 'it was stopped by the operator' };
        if (code === 'owner_broadcast') return { audio: false, text: pl
            ? 'zosta\u0142 zako\u0144czony na czas transmisji w\u0142a\u015bciciela'
            : 'it was ended for an owner broadcast' };
        if (code === 'session_cap') return { audio: false, text: pl
            ? 'osi\u0105gn\u0105\u0142 limit d\u0142ugo\u015bci sesji'
            : 'it reached the session length limit' };
        return { audio: false, text: r };      // no code, or unknown: verbatim, no advice
    }
    var c = classify(ep.last_end_code, ep.last_end_args, ep.last_end_reason);
    // Dash, not a colon: the audio reasons carry a colon of their own
    // ("unusable audio: 1 track(s) x 2 ch"), and two colons in one
    // sentence reads as a parsing error rather than a sentence. Applied
    // to both leads so the separator does not depend on which reason
    // happened to arrive.
    var lead = c.refused
        ? (pl ? 'Ostatni strumie\u0144 testowy zosta\u0142 odrzucony - '
              : 'The last test stream was refused - ')
        : c.audio
        ? (pl ? 'Ostatni strumie\u0144 testowy zosta\u0142 zatrzymany - '
              : 'The last test stream was stopped - ')
        : (pl ? 'Ostatni strumie\u0144 testowy zako\u0144czy\u0142 si\u0119 - '
              : 'The last test stream ended - ');
    var advice = !c.audio ? '' : (pl
        ? ' Punkt ko\u0144cowy wymaga d\u017awi\u0119ku ambisonicznego: 4 kana\u0142y (pierwszego rz\u0119du) '
          + 'lub 16 kana\u0142\u00f3w (trzeciego rz\u0119du); zwyk\u0142y d\u017awi\u0119k stereo lub mono '
          + 'nie zostanie odtworzony.'
        : ' The endpoint needs ambisonic audio: 4 channels (first order) or 16 channels (third order); '
          + 'plain stereo or mono will not play.');
    ['En', 'Pl'].forEach(function (k) {
        var b = document.getElementById('gnLangEnd' + k);
        if (b) b.classList.toggle('on', gnLang() === k.toLowerCase());
    });
    document.getElementById('guestEndReasonText').textContent =
        (c.full ? c.text : lead + c.text + '.') + advice;
    box.hidden = false;
}

// Guest test endpoint state. The name is attacker-controlled input
// (any RTMP pusher chooses it); it is sanitised server-side AND only
// ever inserted here via textContent, never innerHTML.
function setGuestCell(ep) {
    renderGuestNotice(ep);
    renderGuestEndReason(ep);
    var el = document.getElementById('stGuest');
    if (!el) return;
    // no endpoint field at all = feature disabled on this deployment:
    // the cell disappears rather than advertising a dead endpoint
    var cell = el.closest ? el.closest('.cell') : null;
    if (!ep) { if (cell) cell.hidden = true; return; }
    if (cell) cell.hidden = false;
    if (!ep.state || ep.state === 'free') {
        el.textContent = ep.cooldown_s ? 'free (cooldown ' + ep.cooldown_s + 's)' : 'free';
        return;
    }
    var mins = ep.remaining_s != null ? Math.max(0, Math.round(ep.remaining_s / 60)) : null;
    if (ep.state === 'guest' || ep.state === 'live') {
        el.textContent = 'in use' + (ep.name ? ' (' + ep.name + ')' : '')
            + (mins != null ? ', ~' + (mins >= 60 ? Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min' : mins + ' min') + ' left' : '');
    } else if (ep.state === 'handover') {
        el.textContent = 'switching over...';
    } else if (ep.state === 'grace') {
        el.textContent = 'reconnect window' + (ep.remaining_s != null ? ' (' + ep.remaining_s + ' s)' : '');
    } else if (ep.state === 'owner') {
        el.textContent = 'taken by owner';
    } else {
        el.textContent = ep.state;
    }
}

// Built-in generic disclaimer: a deployment that enables the guest
// endpoint gets a GDPR notice even with no brand.json at all. Every
// sentence describes stack behaviour, not a deployment (the numbers
// interpolate, and reporting happens via the button right below, so
// no contact address is needed). brand.json guestDisclaimer replaces
// this wholesale when present.
var GN_DEFAULT = {
    en: { short: 'Open test endpoint: this stream was submitted by a third party.',
          full: 'Open test endpoint. Anyone may broadcast to this endpoint. Streams are submitted by third parties and are not reviewed before they appear. Sessions end automatically after {MAX_H} hours.\n\nTo report a stream, use the report button below. Reported streams are reviewed and removed where appropriate.\n\nConnection details (IP address, stream name and session times) are logged for the purpose of operating and moderating the service, and are retained for {RETENTION_DAYS} days. After that only pseudonymised session statistics are kept: the network part of the address, the first and last character of the stream name, country, and the session\'s start, length and end reason.\n\nIf you report a stream, your IP address is logged with the report to prevent abuse of the reporting function, and is retained under the same {RETENTION_DAYS}-day rule.\n\nPublishers who misuse the endpoint may be blocked by network address for up to {BAN_DAYS} days.\n\nMore under Privacy at the bottom of this page.' },
    pl: { short: 'Otwarty punkt testowy: ta transmisja pochodzi od osoby trzeciej.',
          full: 'Otwarty punkt testowy. Ka\u017cdy mo\u017ce nadawa\u0107 na ten punkt. Transmisje s\u0105 przesy\u0142ane przez osoby trzecie i nie s\u0105 sprawdzane przed ich pojawieniem si\u0119. Sesje ko\u0144cz\u0105 si\u0119 automatycznie po maksymalnie {MAX_H} godz.\n\nAby zg\u0142osi\u0107 transmisj\u0119, u\u017cyj przycisku poni\u017cej. Zg\u0142oszone transmisje s\u0105 sprawdzane i w uzasadnionych przypadkach usuwane.\n\nSzczeg\u00f3\u0142y po\u0142\u0105czenia (adres IP, nazwa transmisji i czas sesji) s\u0105 rejestrowane w celu obs\u0142ugi i moderacji us\u0142ugi oraz przechowywane przez {RETENTION_DAYS} dni. P\u00f3\u017aniej zostaj\u0105 tylko spseudonimizowane statystyki sesji: cz\u0119\u015b\u0107 sieciowa adresu, pierwszy i ostatni znak nazwy transmisji, kraj oraz pocz\u0105tek, d\u0142ugo\u015b\u0107 i pow\u00f3d zako\u0144czenia sesji.\n\nW przypadku zg\u0142oszenia transmisji adres IP zg\u0142aszaj\u0105cego jest rejestrowany wraz ze zg\u0142oszeniem w celu zapobiegania nadu\u017cyciom funkcji zg\u0142aszania i przechowywany zgodnie z t\u0105 sam\u0105 zasad\u0105 {RETENTION_DAYS} dni.\n\nNadawcy nadu\u017cywaj\u0105cy punktu ko\u0144cowego mog\u0105 zosta\u0107 zablokowani na podstawie adresu sieciowego na okres do {BAN_DAYS} dni.\n\nWi\u0119cej w sekcji Prywatno\u015b\u0107 na dole strony.' }
};

// Disclaimer language: gnLang() is above, shared with the Privacy notice.
// Flag clicks must not toggle the <details> they sit in.
// Both pairs drive the same stored preference and re-render both
// panels: only one of the two is ever visible, so a switch made on
// either has to take effect on the other.
['gnLang', 'gnLangEnd'].forEach(function (prefix) {
    ['En', 'Pl'].forEach(function (k) {
        var b = document.getElementById(prefix + k);
        if (!b) return;
        b.addEventListener('click', function (ev) {
            ev.preventDefault(); ev.stopPropagation();
            try { localStorage.setItem('gnLang', k.toLowerCase()); } catch (e) {}
            renderGuestNotice(window.__LAST_EP__);
            renderGuestEndReason(window.__LAST_EP__);
            renderPrivacy();
        });
    });
});


(function () {
    var rb = document.getElementById('guestReportBtn');
    if (!rb) return;
    rb.addEventListener('click', function () {
        rb.disabled = true;
        var pl = gnLang() === 'pl';
        fetch('/api/guest/report', { method: 'POST' })
            .then(function (r) { return r.json().catch(function () { return {}; }); })
            .then(function (b) {
                rb.dataset.state = 'done';
                // three honest outcomes: accepted, rate-limited, or the
                // stale-tab race where the session ended before the tap
                rb.textContent = (b && b.ok)
                    ? (pl ? 'Zg\u0142oszono. Dzi\u0119kujemy.' : 'Reported. Thank you.')
                    : (b && b.reason === 'no active session')
                    ? (pl ? 'Transmisja ju\u017c si\u0119 zako\u0144czy\u0142a; nie ma czego zg\u0142osi\u0107.' : 'The stream has already ended; nothing to report.')
                    : (pl ? 'Zg\u0142oszenie ju\u017c przyj\u0119te.' : 'Report already received.');
            })
            .catch(function () {
                rb.textContent = pl ? 'Nie uda\u0142o si\u0119 wys\u0142a\u0107 zg\u0142oszenia.' : 'Could not send the report.';
                rb.disabled = false;
            });
    });
})();
