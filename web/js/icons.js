// Original minimal geometric line icons for Arena Studio (24x24, stroke=currentColor)
const P = {
  overview: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="7.2" stroke-dasharray="3.2 2.45"/><path d="M12 2.5v2.3M12 19.2v2.3M2.5 12h2.3M19.2 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>',
  bp: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M9 4.5v15M15 4.5v15M3.5 9.5h5.5M15 9.5h5.5"/>',
  lineup: '<rect x="3.5" y="5.5" width="6.5" height="13" rx="1"/><rect x="14" y="5.5" width="6.5" height="13" rx="1"/><path d="M10 12h4"/>',
  score: '<rect x="3.5" y="4" width="17" height="16" rx="1.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4v5.5M14.5 4v5.5M9.5 14.5V20M14.5 14.5V20"/>',
  postgame: '<path d="M4 20h16M6 20V13h3v7M10.5 20V8h3v12M15 20V5h3v15"/>',
  peak: '<path d="M3 19.5l5.5-11 4 6.5 3-4.5 5.5 9z"/><path d="M9.5 6.5L12 3.5l2.5 3"/>',
  music: '<path d="M10 17.5V6l9-2v11.5"/><ellipse cx="7.5" cy="17.5" rx="2.5" ry="2"/><ellipse cx="16.5" cy="15.5" rx="2.5" ry="2"/>',
  records: '<circle cx="4.5" cy="6.5" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="17.5" r="1"/><path d="M8.5 6.5h11.5M8.5 12h11.5M8.5 17.5h11.5"/>',
  camera: '<rect x="3" y="6.5" width="12.5" height="11" rx="2"/><path d="M15.5 10.5l5.5-3v9l-5.5-3z"/>',
  tv: '<rect x="2.5" y="4.5" width="19" height="13" rx="2"/><path d="M8.5 20.5h7M12 17.5v3"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.5 9.2c0-1.5 1.1-2.5 2.6-2.5 1.4 0 2.4.9 2.4 2.2 0 1.4-1.2 2-2.5 2.7v1.2"/><circle cx="12" cy="16.8" r=".8" fill="currentColor"/>',
  plus: '<path d="M12 4.5v15M4.5 12h15"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M6 15.5H5a1.8 1.8 0 0 1-1.8-1.8V5A1.8 1.8 0 0 1 5 3.2h8.7A1.8 1.8 0 0 1 15.5 5v1"/>',
  link: '<path d="M9.5 14.5l5-5"/><path d="M8.2 10.2l-2.5 2.5a3.8 3.8 0 0 0 5.4 5.4l2.5-2.5"/><path d="M15.8 13.8l2.5-2.5a3.8 3.8 0 0 0-5.4-5.4l-2.5 2.5"/>',
  trash: '<path d="M4 6.5h16M9 6.5V4.2h6v2.3M6.5 6.5l1 13.5h9l1-13.5M10 10.5v6M14 10.5v6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.8"/><path d="M15.8 15.8L20.5 20.5"/>',
  power: '<path d="M12 3v8.5"/><path d="M7.2 6.8a7.8 7.8 0 1 0 9.6 0"/>',
  play: '<polygon points="7,4.5 19.5,12 7,19.5"/>',
  pause: '<rect x="6.5" y="4.5" width="3.5" height="15" rx="1"/><rect x="14" y="4.5" width="3.5" height="15" rx="1"/>',
  undo: '<path d="M4.5 8h9.5a5.5 5.5 0 1 1 0 11H8"/><path d="M8.5 4.5L4.5 8l4 3.5"/>',
  redo: '<path d="M19.5 8H10a5.5 5.5 0 1 0 0 11h6"/><path d="M15.5 4.5L19.5 8l-4 3.5"/>',
  refresh: '<path d="M19.5 8.5A8 8 0 0 0 5.2 9"/><path d="M4.5 15.5A8 8 0 0 0 18.8 15"/><path d="M16 8.5h4v-4M8 15.5H4v4"/>',
  eye: '<path d="M2.5 12C4.8 7.8 8.2 5.8 12 5.8s7.2 2 9.5 6.2c-2.3 4.2-5.7 6.2-9.5 6.2S4.8 16.2 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  check: '<polyline points="4.5,12.5 9.8,17.5 19.5,6.8"/>',
  x: '<path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/>',
  send: '<polygon points="3.5,11.5 20.5,3.5 14.5,20.5 11.2,13.8"/><path d="M11.2 13.8L20.5 3.5"/>',
  swap: '<path d="M7 18V5M4 8l3-3 3 3M17 6v13M14 16l3 3 3-3"/>',
  shield: '<path d="M12 3l7.5 2.8v5.7c0 4.8-3.1 8-7.5 9.5-4.4-1.5-7.5-4.7-7.5-9.5V5.8z"/>',
  clock: '<circle cx="12" cy="12" r="9.2"/><path d="M12 6.8V12l3.8 2.2"/>',
  star: '<polygon points="12,3 14.7,8.8 21,9.5 16.3,13.9 17.6,20.2 12,17.1 6.4,20.2 7.7,13.9 3,9.5 9.3,8.8"/>',
  mvp: '<path d="M8 20.5h8M12 16.5v4"/><path d="M7 4.5h10v4.2a5 5 0 0 1-10 0z"/><path d="M7 6.5H4.2a2.8 2.8 0 0 0 2.8 3.6M17 6.5h2.8a2.8 2.8 0 0 1-2.8 3.6"/>'
};
export function icon(name, size = 16, cls = '') {
  const body = P[name] || P.overview;
  return '<svg class="ic ' + cls + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>';
}
