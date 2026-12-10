import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

/* Leaflet's stock marker images break under a bundler, so the pin is drawn inline:
   a teardrop whose tip sits exactly on the point the coordinates describe. */
const pinIcon = L.divIcon({
  className: "map-pin",
  html: '<svg width="26" height="36" viewBox="0 0 26 36" aria-hidden="true" focusable="false"><path d="M13 1.2C6.6 1.2 1.4 6.4 1.4 12.8c0 8.8 11.6 21.6 11.6 21.6s11.6-12.8 11.6-21.6C24.6 6.4 19.4 1.2 13 1.2z" fill="currentColor"/><circle cx="13" cy="12.8" r="4.8" fill="#fff"/></svg>',
  iconSize: [26, 36],
  iconAnchor: [13, 35],
});

const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
/* The municipality this portal serves, so the first view is the citizen's own city. */
const FALLBACK_CENTER = [28.6692, 77.4538];
const FALLBACK_ZOOM = 12;

/* A tap drops the pin, a drag moves it, and every move is reported upward with
   `settled` false while the finger is down and true once it lifts, so the caller can
   update the coordinates continuously and only look up the address when the pin stops. */
export function MapPicker({ lat, lon, onPick, label }) {
  const holder = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;

  useEffect(() => {
    const node = holder.current;
    if (!node) return undefined;
    const hasPoint = lat != null && lon != null;
    const map = L.map(node, {
      center: hasPoint ? [lat, lon] : FALLBACK_CENTER,
      zoom: hasPoint ? 16 : FALLBACK_ZOOM,
      zoomControl: true,
      scrollWheelZoom: false,
      attributionControl: true,
    });
    map.attributionControl.setPrefix(false);
    mapRef.current = map;

    const marker = L.marker(hasPoint ? [lat, lon] : FALLBACK_CENTER, {
      draggable: true, icon: pinIcon, autoPan: true, keyboard: false,
    });
    markerRef.current = marker;
    if (hasPoint) marker.addTo(map);

    const drop = (latitude, longitude, settled) => {
      marker.setLatLng([latitude, longitude]);
      if (!map.hasLayer(marker)) marker.addTo(map);
      pickRef.current?.(latitude, longitude, settled);
    };

    map.on("click", (event) => drop(event.latlng.lat, event.latlng.lng, true));
    marker.on("drag", () => {
      const point = marker.getLatLng();
      pickRef.current?.(point.lat, point.lng, false);
    });
    marker.on("dragend", () => {
      const point = marker.getLatLng();
      pickRef.current?.(point.lat, point.lng, true);
    });

    /* Tiles are requested only once the map is near the viewport, so the form becomes
       usable without waiting on the network. */
    const tiles = L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION, updateWhenIdle: true, keepBuffer: 1 });
    let observer = null;
    if (typeof IntersectionObserver === "function") {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          tiles.addTo(map);
          observer.disconnect();
        }
      }, { rootMargin: "300px" });
      observer.observe(node);
    } else {
      tiles.addTo(map);
    }

    const resize = () => map.invalidateSize();
    const resizer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    resizer?.observe(node);
    const settle = setTimeout(resize, 60);

    return () => {
      clearTimeout(settle);
      observer?.disconnect();
      resizer?.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    /* Built once. Later pin changes arrive through the props effect below. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || lat == null || lon == null) return;
    /* The pin exists from the start but only joins the map once there is a point, so a
       fix that happens to match the starting centre still shows it. */
    if (!map.hasLayer(marker)) marker.addTo(map);
    const current = marker.getLatLng();
    if (Math.abs(current.lat - lat) < 1e-9 && Math.abs(current.lng - lon) < 1e-9) return;
    marker.setLatLng([lat, lon]);
    if (!map.getBounds().pad(-0.2).contains([lat, lon])) map.setView([lat, lon], Math.max(map.getZoom(), 15));
  }, [lat, lon]);

  return <div className="map-picker" ref={holder} role="region" aria-label={label} />;
}
