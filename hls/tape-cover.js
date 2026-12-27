// tape-cover.js
(function () {
  const tapeCover = document.getElementById('tape-cover');
  
  if (tapeCover) {
    tapeCover.innerHTML = `
      <div class="tape-cover-inner">
        <h2>Tape Cover</h2>
        <p>Loaded from external script.</p>
      </div>
    `;
  }
})();