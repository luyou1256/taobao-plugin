(function () {
  var m = chrome.runtime.getManifest();
  document.getElementById('ver').textContent = 'v' + m.version;
  var log = document.getElementById('log');
  var list = (typeof TBTK_CHANGELOG !== 'undefined' ? TBTK_CHANGELOG : []);
  list.forEach(function (entry) {
    var li = document.createElement('li');
    var b = document.createElement('b');
    b.textContent = 'v' + entry.v + '（' + entry.date + '）';
    li.appendChild(b);
    if (entry.notes && entry.notes.length === 1) {
      li.appendChild(document.createTextNode('：' + entry.notes[0]));
    } else if (entry.notes && entry.notes.length) {
      var ul = document.createElement('ul');
      entry.notes.forEach(function (n) {
        var sub = document.createElement('li');
        sub.textContent = n;
        ul.appendChild(sub);
      });
      li.appendChild(ul);
    }
    log.appendChild(li);
  });
})();
