// tape-cover.js
(function () {
  if (document.getElementById('tape-cover')) return;

  const tapeCover = document.createElement('div');
  tapeCover.id = 'tape-cover';
  document.body.appendChild(tapeCover);

  const app = document.getElementById('videoWrapper');
  if (app && app.nextSibling !== tapeCover) {
    app.parentNode.insertBefore(tapeCover, app.nextSibling);
  }
})();