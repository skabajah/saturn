// tape-cover.js
(function () {
  // Create the div since it doesn't exist yet
  const tapeCover = document.createElement('div');
  tapeCover.id = 'tape-cover';

  // Optional: add content inside it
  tapeCover.innerHTML = `
    <div class="tape-cover-inner">
      <h2>Tape Cover</h2>
      <p>Injected at the end of body.</p>
    </div>
  `;

  // Append as the LAST child of <body> (after #app and footer script)
  document.body.appendChild(tapeCover);
})();