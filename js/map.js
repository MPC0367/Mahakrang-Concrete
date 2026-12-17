/* O2: the plant's map in Mahakrang's own colours, and how far the visitor is from it (17 Dec 2026).
   The owner: "Make the map on google maps in the theme of mahakrang and do something similar to burgerbro's website
   map where you can see the distance from you to the plant". Built as Burger Bro's map is: MapLibre (cdnjs, pinned
   with its integrity hash) draws OpenFreeMap's open street map, repainted in the site's white, grey, ink and red,
   with the plant as the red wordmark tile. Google's own map stays in the page and comes back by itself whenever the
   drawn map cannot start (no WebGL, a blocked file, nothing drawn in 12 s), and without JavaScript.
   The visitor's location is asked for only when they press the button (or reused quietly if they allowed it
   before); the distance is worked out here, in a straight line, and the location is never sent anywhere. */
(function () {
  var sec = document.querySelector('[data-map]');
  if (!sec) return;
  var frame = sec.querySelector('[data-map-frame]'), canvas = sec.querySelector('[data-map-canvas]');
  var far = sec.querySelector('[data-map-far]'), near = sec.querySelector('[data-map-near]'), out = sec.querySelector('[data-map-km]');
  var PLANT = [100.4078332, 13.9532367]; // [lng, lat], the company's own Google Maps pin
  var th = (document.documentElement.lang || 'th').slice(0, 2) !== 'en';
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var MAPLIBRE = 'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/5.24.0/';
  var STYLE = 'https://tiles.openfreemap.org/styles/positron';
  var C = { paper: '#F2F2F0', ink: '#101010', soft: '#5A5A5A', white: '#FFFFFF', red: '#D80B19', water: '#D6DCE1',
    green: '#E5E8E1', built: '#E3E3E0', edge: '#D2D2CE', line: '#B9B9B4', motor: '#C4C4BF', motorEdge: '#8F8F8A' };
  var T = th ? {
    plant: 'มหาแกร่ง คอนกรีต', you: 'คุณอยู่ตรงนี้', ask: 'กำลังหาตำแหน่งของคุณ…',
    km: function (d) { return 'คุณอยู่ห่างโรงงานประมาณ ' + d + ' (วัดเป็นเส้นตรง)'; },
    off: 'เปิดตำแหน่งของคุณไม่ได้ กด “เส้นทาง” เพื่อดูเส้นทางใน Google Maps แทน', m: ' ม.', kmU: ' กม.'
  } : {
    plant: 'Mahakrang Concrete', you: 'You are here', ask: 'Finding where you are…',
    km: function (d) { return 'You are about ' + d + ' from the plant, in a straight line'; },
    off: 'Your location is not available. Use Directions to see the route in Google Maps.', m: ' m', kmU: ' km'
  };
  var map = null, mode = 'none', you = null, youMarker = null, asking = false, ready = false;

  function kmBetween(a, b) {
    var r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371 * 2 * Math.asin(Math.sqrt(h));
  }
  function kmText(km) {
    if (km < 1) return Math.max(50, Math.round(km * 20) * 50) + T.m;
    return (km < 100 ? km.toFixed(1) : String(Math.round(km))) + T.kmU;
  }
  function names() {
    return th ? ['coalesce', ['get', 'name:th'], ['get', 'name']]
      : ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];
  }
  function paint(style) {
    style.layers = style.layers.filter(function (l) { return l.type !== 'raster' && !/shield/.test(l.id); });
    style.layers.forEach(function (l) {
      var id = l.id, p = l.paint = l.paint || {};
      if (l.type === 'background') p['background-color'] = C.paper;
      else if (id === 'water') p['fill-color'] = C.water;
      else if (id === 'waterway') p['line-color'] = C.water;
      else if (id === 'park' || /^landcover/.test(id)) p['fill-color'] = C.green;
      else if (id === 'landuse_residential') p['fill-color'] = 'rgba(228, 228, 224, .5)';
      else if (id === 'building') { p['fill-color'] = C.built; p['fill-outline-color'] = C.edge; }
      else if (/^aeroway/.test(id)) p[l.type + '-color'] = C.edge;
      else if (id === 'highway_path' || id === 'road_pier') p['line-color'] = C.edge;
      else if (id === 'highway_minor') { p['line-color'] = C.white; p['line-opacity'] = 1; }
      else if (/motorway.*casing/.test(id)) p['line-color'] = C.motorEdge;
      else if (/motorway.*inner/.test(id)) p['line-color'] = C.motor;
      else if (/major_casing/.test(id)) p['line-color'] = C.line;
      else if (/major_inner/.test(id)) p['line-color'] = C.white;
      else if (/subtle/.test(id)) p['line-color'] = C.edge;
      else if (/^railway/.test(id) || /^boundary/.test(id)) p['line-color'] = C.line;
      if (l.type === 'symbol' && l.layout && l.layout['text-field']) {
        l.layout['text-field'] = names();
        p['text-color'] = /^highway|^road|^waterway/.test(id) ? C.soft : C.ink;
        p['text-halo-color'] = C.paper;
        p['text-halo-width'] = 1.5;
      }
    });
    return style;
  }

  function google() {
    if (mode === 'google') return;
    mode = 'google';
    if (map) { try { map.remove(); } catch (e) {} map = null; }
    ready = false;
    youMarker = null;
    if (canvas) canvas.hidden = true;
    if (frame) { if (!frame.getAttribute('src') && frame.dataset.src) frame.src = frame.dataset.src; frame.hidden = false; }
    sec.classList.remove('is-drawn');
  }

  function line() {
    if (!map || !you || !ready) return;
    var data = { type: 'Feature', geometry: { type: 'LineString', coordinates: [you, PLANT] } };
    var src = map.getSource('mk-reach');
    if (src) { src.setData(data); return; }
    map.addSource('mk-reach', { type: 'geojson', data: data });
    map.addLayer({ id: 'mk-reach', type: 'line', source: 'mk-reach', layout: { 'line-cap': 'round' },
      paint: { 'line-color': C.red, 'line-width': 2.5, 'line-dasharray': [1.4, 1.6] } });
  }

  function showYou() {
    if (!you) return;
    var km = kmBetween(you, PLANT);
    if (out) { out.textContent = T.km(kmText(km)); out.hidden = false; }
    if (!map || !window.maplibregl) return;
    if (!youMarker) {
      var dot = document.createElement('div');
      dot.className = 'mk-you';
      dot.innerHTML = '<span class="mk-you__label"></span>';
      youMarker = new window.maplibregl.Marker({ element: dot, anchor: 'center' }).setLngLat(you).addTo(map);
    } else youMarker.setLngLat(you);
    youMarker.getElement().firstChild.textContent = T.you + ' · ' + kmText(km);
    line(); // before the map's first load, the load handler draws it
    if (km <= 150) {
      var box = new window.maplibregl.LngLatBounds(you, you); box.extend(PLANT);
      map.fitBounds(box, { padding: { top: 90, bottom: 70, left: 70, right: 70 }, maxZoom: 15, animate: !reduce });
    }
  }

  function ask(byHand) {
    if (!navigator.geolocation || asking) return;
    asking = true;
    if (byHand && out) { out.textContent = T.ask; out.hidden = false; }
    navigator.geolocation.getCurrentPosition(function (pos) {
      asking = false;
      you = [pos.coords.longitude, pos.coords.latitude];
      showYou();
    }, function () {
      asking = false;
      if (byHand && out) { out.textContent = T.off; out.hidden = false; }
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  }

  function start() {
    var ml = window.maplibregl;
    if (!ml || !canvas) { google(); return; }
    fetch(STYLE).then(function (r) { if (!r.ok) throw new Error('style ' + r.status); return r.json(); }).then(function (style) {
      if (mode !== 'loading') return;
      canvas.hidden = false; // the map measures its box when it starts
      try {
        map = new ml.Map({
          container: canvas, style: paint(style), center: PLANT, zoom: 14.2,
          cooperativeGestures: true, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
          locale: th ? {
            'NavigationControl.ZoomIn': 'ขยาย', 'NavigationControl.ZoomOut': 'ย่อ',
            'CooperativeGesturesHandler.WindowsHelpText': 'กด Ctrl ค้างไว้แล้วเลื่อนเพื่อซูมแผนที่',
            'CooperativeGesturesHandler.MacHelpText': 'กด ⌘ ค้างไว้แล้วเลื่อนเพื่อซูมแผนที่',
            'CooperativeGesturesHandler.MobileHelpText': 'ใช้สองนิ้วเพื่อเลื่อนแผนที่',
            'AttributionControl.ToggleAttribution': 'ข้อมูลแผนที่', 'Map.Title': 'แผนที่'
          } : {}
        });
      } catch (e) { google(); return; } // no WebGL
      map.touchZoomRotate.disableRotation();
      map.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
      map.addControl(new ml.AttributionControl({ compact: false }), 'bottom-right');
      var pin = document.createElement('div');
      pin.className = 'mk-pin';
      pin.innerHTML = '<img src="/img/brand/favicon.svg" alt="" width="44" height="44"><span class="mk-pin__name"></span>';
      pin.lastChild.textContent = T.plant;
      new ml.Marker({ element: pin, anchor: 'bottom' }).setLngLat(PLANT).addTo(map);
      if (frame) { frame.hidden = true; frame.dataset.src = frame.getAttribute('src'); frame.removeAttribute('src'); } // Google's map is not loaded as well
      sec.classList.add('is-drawn');
      var late = setTimeout(google, 12000); // nothing drawn in time: Google's map instead
      map.once('load', function () { clearTimeout(late); ready = true; if (mode === 'loading') mode = 'drawn'; if (you) showYou(); });
      map.on('error', function (e) { if (mode === 'loading' && e && e.error && /style|WebGL/i.test(String(e.error.message))) google(); });
    }).catch(google);
  }

  function load() {
    if (mode !== 'none') return;
    mode = 'loading';
    if (!window.fetch || !canvas) { google(); return; }
    var css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = MAPLIBRE + 'maplibre-gl.css'; css.crossOrigin = 'anonymous';
    css.integrity = 'sha512-KIMsMWIdnoG9OwZa+oaIafmbDonqck1UCmq+/zcUi2aaZ97N9QE6TqpTM+n36EO40HGh64hU/375zxtjx7WTyQ==';
    document.head.appendChild(css);
    var js = document.createElement('script');
    js.src = MAPLIBRE + 'maplibre-gl.js'; js.crossOrigin = 'anonymous';
    js.integrity = 'sha512-rOFgoUgWaVi69JW1dzBu6PWF9xKW9rxYfY5u2SexFABHhWk0qUWkJoWNz4UuZRMvSXsNZG66+tU5B+HlwWF5kA==';
    js.onload = start; js.onerror = google;
    document.head.appendChild(js);
  }

  // the distance: asked for only on a press; reused quietly when the browser already has the visitor's yes
  if (navigator.geolocation && far && near) {
    far.hidden = false;
    near.addEventListener('click', function () { ask(true); });
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'geolocation' }).then(function (st) { if (st.state === 'granted') ask(false); }, function () {});
    }
  }
  // the map files load only as the section comes near
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) {
      if (!es.some(function (e) { return e.isIntersecting; })) return;
      io.disconnect(); load();
    }, { rootMargin: '100% 0px' });
    io.observe(sec);
  } else load();
})();
