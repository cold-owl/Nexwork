document.addEventListener('DOMContentLoaded', () => {
  const button = document.getElementById('offline-retry-btn');
  if (button) {
    button.addEventListener('click', () => {
      window.location.reload();
    });
  }
});
