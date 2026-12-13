// The Server status panel and the spec tiles, from the status file that
// telemetry writes every minute (/status/status.json). Live page only.
(function(){
  function dur(s){ if(s==null) return "-"; var d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60); return (d?d+"d ":"")+(h?h+"h ":"")+m+"m"; }
  function set(id,t){ var e=document.getElementById(id); if(e) e.textContent=t; }
  // Only the spec card abbreviates "Ambisonics" to "HOA" (its subtext line
  // wraps otherwise; the kicker overlay has no such constraint and shows
  // the full word). spatial_audio is server-generated from an integer
  // channel count and a fixed ordinal-suffix lookup (see
  // telemetry/collect.py) - never externally supplied text - so splicing
  // in the <abbr> markup here is safe. "HOA" (Higher-Order Ambisonics)
  // means order >= 2; 1st-order keeps the full word.
  function setSpecSpatial(id,t){
    var e=document.getElementById(id); if(!e) return;
    var m=/^(\d+)(st|nd|rd|th)-order Ambisonics$/.exec(t||"");
    if(m && m[1]!=="1"){
      e.textContent=""; e.appendChild(document.createTextNode(m[1]+m[2]+"-order "));
      var a=document.createElement("abbr"); a.title="Higher-Order Ambisonics"; a.textContent="HOA";
      e.appendChild(a);
    } else { e.textContent=t; }
  }
  function poll(){
    fetch("/status/status.json?_="+Date.now(),{cache:"no-store"}).then(function(r){return r.json();}).then(function(s){
      // Badge and dot come from /api/live when that probe is reachable; this
      // is only the fallback for a deployment running without telemetry.
      // Same words as the /api/live path (setBroadcastBadge in shared.js);
      // the status file cannot say whose stream it is, so no name.
      if(!window.probeOk){
        setBroadcastBadge(!!s.live, !!s.publishing, '');
      }
      // Endpoint cell from the status file too, so it renders even when
      // /api/live is unreachable (uses the shared textContent-only setter).
      if (s.endpoint && typeof setGuestCell === 'function') setGuestCell(s.endpoint);
      var cc=s.countries||{}, ccs=Object.keys(cc).map(function(k){return k+" "+cc[k];}).join(" · ");
      set('stViewers',(s.viewers||0)+(ccs?"  ("+ccs+")":""));
      set('stRes',s.resolution||"-"); set('stBr',s.bitrate||"-"); set('stUp',dur(s.uptime_s));
      // Spec tiles track the manifest, so a stream of a different ambisonic
      // order or codec pointed at this server describes itself correctly.
      if(s.video_codec) set('stCodec',((window.__PROJ__ && PROJECTIONS[window.__PROJ__.value].label) || "360°")+" "+s.video_codec);
      // Delivery container follows the video codec, the same rule the
      // encoder applies (H.264 passthrough is packaged as fMP4, VP9 as
      // WebM), so derive it instead of hardcoding one. A fixed label is
      // how this card came to claim WebM while the stream was all-fMP4.
      // Only the literals below are interpolated, never s.video_codec.
      if(s.video_codec){
        var vcu=String(s.video_codec).toUpperCase(), cont="";
        if(vcu.indexOf("VP9")>=0||vcu.indexOf("VP8")>=0) cont="WebM";
        else if(vcu.indexOf("H.264")>=0||vcu.indexOf("H264")>=0||vcu.indexOf("AVC")>=0||
                vcu.indexOf("H.265")>=0||vcu.indexOf("HEVC")>=0) cont="fMP4";
        var delEl=document.getElementById('stDelivery');
        if(delEl) delEl.innerHTML='MPEG-DASH <small>live'+(cont?", "+cont:"")+'</small>';
      }
      if(s.audio_codec) set('stACodec',s.audio_codec);
      if(s.audio_channels){
        set('stCh',s.audio_channels); set('stCh2',s.audio_channels);
        // Only a perfect-square channel count is a full ambisonic set, so
        // anything else drops the order claim and the ACN/SN3D note.
        setSpecSpatial('stSpatial', s.spatial_audio || "Channel-based");
        set('stConv', s.spatial_audio ? " · ACN/SN3D" : "");
        set('stKicker', s.spatial_audio || (s.audio_channels+"-channel audio"));
        // and the line under the title, which used to claim 3rd order and
        // 16 channels whatever the stream carried
        set('heroAudio', s.spatial_audio
            ? s.spatial_audio.replace(/ Ambisonics$/, " Ambisonic sound")+" ("+s.audio_channels+" channels)"
            : s.audio_channels+"-channel sound");
        // Same facts under the Broadcast badge, so the open Server status
        // panel says what the stream currently is without a scroll.
        set('stOrder', (s.spatial_audio ? s.spatial_audio.replace(/ Ambisonics$/, "") + " · " : "") + s.audio_channels + " ch");
      }
    }).catch(function(){ set('stViewers',"unavailable"); });
  }
  if (MODE === 'live') { poll(); setInterval(poll, 15000); }
})();
