// Settings for your portrait. All positions are fractions of the photo:
// x: 0 = left edge, 1 = right edge   y: 0 = top, 1 = bottom.
//
// Easiest way to fill these in: open index.html, choose your photo(s), press C and click
// your eyes and chin. The page prints the numbers for you to paste here.
// Press D any time to see these shapes drawn over your photo.
//
// Your photos are NOT stored here. `node tools/embed-photo.js pic1.jpg pic2.jpg pic3.jpg`
// writes them to my-portrait.js, which .gitignore keeps out of the repo.
window.PORTRAIT_SETTINGS = {
  // Eye centres and sizes, used for blinking and eyes that follow the cursor.
  eyes: [
    { x: 0.40, y: 0.36, w: 0.07, h: 0.04 },
    { x: 0.56, y: 0.36, w: 0.07, h: 0.04 }
  ],
  // Rough face oval (centre and half-size). Dark areas outside it are treated as hair.
  face: { x: 0.48, y: 0.45, w: 0.16, h: 0.28 },
  // Which way the wind blows the hair: x 1 = to the right, -1 = to the left; y -0.2 = slightly up.
  wind: { x: 1, y: -0.2 },
  // Optional: dark clothing areas (polygons) so they breathe instead of blowing like hair.
  body: [],
  // Optional: if a hand is visible, its outline (polygon)...
  hand: [],
  // ...and each finger as a line from knuckle to fingertip
  fingers: []
};

window.BIRTHDAY_CONFIG = {
  title: "Happy Birthday, My Dear Bestiee! \u2728",
  subtitle: "Wishing you endless smiles, laughter, and magic today and always \uD83C\uDF82\uD83D\uDC96",
  slideSeconds: 9,
  confetti: true
};

window.PORTRAIT_SRC = "";       // single embedded photo (optional)
window.PORTRAIT_PLAYLIST = [];  // multi-photo playlist [{ src, caption, settings }]
