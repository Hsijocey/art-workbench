(() => {
  const inspector = document.querySelector('.inspector');
  const tabs = [...inspector.querySelectorAll('[role="tab"]')];
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
  const inspectorScroll = inspector.querySelector('.inspector-scroll');

  function selectPanel(index) {
    tabs.forEach((tab, position) => {
      const active = position === index;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[position].hidden = !active;
    });
    inspectorScroll.scrollTop = 0;
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectPanel(index));
    tab.addEventListener('keydown', event => {
      const destination = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (destination === undefined) return;
      event.preventDefault();
      selectPanel(destination);
      tabs[destination].focus();
    });
  });

  const canvases = document.querySelector('.canvases');
  const viewOptions = [...document.querySelectorAll('[data-canvas-mode]')];

  function setCanvasMode(mode) {
    canvases.dataset.mode = mode;
    viewOptions.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.canvasMode === mode)));
  }

  viewOptions.forEach(option => option.addEventListener('click', () => setCanvasMode(option.dataset.canvasMode)));
  document.getElementById('stageGrid').addEventListener('click', event => {
    if (canvases.dataset.mode === 'source' && event.target.closest('button')) setCanvasMode('result');
  });
})();
