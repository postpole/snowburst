const loading = document.getElementById('loading');
try {
  const { startGame } = await import('./main.js');
  startGame();
  loading.classList.add('hidden');
} catch (error) {
  console.error('Snowburst startup failed', error);
  loading.setAttribute('role', 'alert');
  loading.textContent = 'Could not start Snowburst. Check your connection and enable WebGL graphics in your browser, then reload.';
}
