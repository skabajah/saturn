// index.js
const VERSIONS = {
  '22': './controls-v22.js',
  '23': './controls-v23.js',
  '24': './controls-v24.js',
};

const order = Object.keys(VERSIONS).sort((a, b) => b - a);

function load(i) {
  return import(VERSIONS[order[i]]).catch(() => {
    if (i + 1 < order.length) return load(i + 1);
    throw new Error('all versions failed');
  });
}

load(0);