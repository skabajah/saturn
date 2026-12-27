// index.js
const VERSIONS = {
  '22': './v22.hls.controls.js',
  // '23': './v23.hls.controls.js',
  
};

const order = Object.keys(VERSIONS).sort((a, b) => b - a);

function load(i) {
  return import(VERSIONS[order[i]]).catch(() => {
    if (i + 1 < order.length) return load(i + 1);
    throw new Error('all versions failed');
  });
}

load(0);