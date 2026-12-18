import { readFileSync, writeFileSync } from "node:fs";
import { geoOrthographic, geoPath, geoGraticule } from "d3-geo";
import { feature } from "topojson-client";
const atlas = JSON.parse(
  readFileSync("node_modules/world-atlas/land-110m.json"),
);
const projection = geoOrthographic()
  .translate([340, 237])
  .scale(213)
  .rotate([-104, -28, -12]);
const path = geoPath(projection).digits(1);
const land = path(feature(atlas, atlas.objects.land));
const nodes = [
  [142, 181],
  [210, 120],
  [283, 164],
  [402, 111],
  [490, 152],
  [558, 68],
  [350, 64],
  [72, 102],
];
const arcs = [
  "M72 102 Q104 82 210 120 T402 111 Q505 73 558 68",
  "M142 181 Q178 115 210 120 Q319 89 402 111 T490 152",
  "M210 120 Q267 -40 402 111 Q492 177 532 256",
  "M283 164 Q314 96 350 64 Q420 12 490 152",
  "M283 164 Q423 4 490 152",
  "M142 181 Q227 159 283 164 T490 152",
  "M72 102 Q197 5 350 64 T558 68",
];
writeFileSync(
  "src/globe.svg",
  `<svg viewBox="0 0 620 232" xmlns="http://www.w3.org/2000/svg" fill="none">
<defs>
<pattern id="dots" patternUnits="userSpaceOnUse" width="4" height="4"><circle cx="2" cy="2" r="1.33" fill="#78f6d6"/></pattern>
<radialGradient id="planet" cx=".45" cy=".12" r=".7"><stop stop-color="#116d68"/><stop offset=".56" stop-color="#06404b"/><stop offset="1" stop-color="#061c2b"/></radialGradient>
<radialGradient id="halo"><stop offset=".55" stop-color="#12deb0" stop-opacity=".35"/><stop offset=".77" stop-color="#02d7c1" stop-opacity=".14"/><stop offset="1" stop-color="#008eb2" stop-opacity="0"/></radialGradient>
<radialGradient id="rim"><stop offset=".72" stop-color="#00a6ac" stop-opacity="0"/><stop offset=".984" stop-color="#23dec3" stop-opacity=".18"/><stop offset="1" stop-color="#8ff9da" stop-opacity=".65"/></radialGradient>
<radialGradient id="spark"><stop stop-color="white"/><stop offset=".33" stop-color="#37ffde" stop-opacity=".58"/><stop offset="1" stop-color="#19dabc" stop-opacity="0"/></radialGradient>
<linearGradient id="route"><stop stop-color="#97ffe1"/><stop offset=".48" stop-color="#efffc6"/><stop offset="1" stop-color="#57edf8"/></linearGradient>
</defs>
<g fill="#a1edd9">${Array.from({ length: 72 }, (_, i) => `<circle cx="${(i * 137.12) % 620}" cy="${((i * i + 283) * 35.37) % 232}" r="${i % 7 === 0 ? 1.25 : 0.7}" opacity="${i % 3 === 0 ? 0.6 : 0.32}"/>`).join("")}</g>
<g stroke="#52dccb" stroke-width=".8" stroke-opacity=".32">
<circle cx="340" cy="237" r="227" stroke-dasharray="1 5"/><circle cx="340" cy="237" r="248"/><circle cx="340" cy="237" r="293" stroke-dasharray="4 7"/>
<ellipse cx="337" cy="168" rx="310" ry="78" transform="rotate(-17 337 168)"/>
</g>
<circle cx="340" cy="237" r="310" fill="url(#halo)"/>
<circle cx="340" cy="237" r="213" fill="url(#planet)" stroke="#56eec4" stroke-width="1.2"/>
<path d="${path(geoGraticule().step([15, 15])())}" stroke="#81ede7" stroke-opacity=".24" stroke-width=".75"/>
<path d="${land}" fill="url(#dots)" opacity=".74" stroke="#88dfdd" stroke-width=".4" stroke-opacity=".4"/>
<circle cx="340" cy="237" r="213" fill="url(#rim)"/>
${arcs.map((d, i) => `<path d="${d}" stroke="url(#route)" stroke-width="${i === 2 ? 1.8 : 1.15}" stroke-dasharray="${[1, 5, 6].includes(i) ? "4 5" : "none"}" opacity="${i === 2 || i === 4 ? 0.96 : 0.54}"/>`).join("")}
${nodes
  .map(
    ([x, y], i) => `<g transform="translate(${x} ${y})">
<circle r="${i === 3 ? 32 : 19}" fill="url(#spark)"/><circle r="${i === 3 ? 16 : 10}" stroke="#b2ffed" opacity=".55"/><circle r="${i === 3 ? 8 : 4.5}" fill="${i % 3 ? "#62efb2" : "#2acdda"}" stroke="white" stroke-width="1.8"/>
${i === 3 ? '<circle r="3" fill="white"/>' : ""}</g>`,
  )
  .join("")}
</svg>`,
);
