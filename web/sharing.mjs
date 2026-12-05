document.querySelector('#stop').addEventListener('click', () => window.desk.stop());
window.desk.onSharing(label => { document.querySelector('#shortcut').textContent = label; });
