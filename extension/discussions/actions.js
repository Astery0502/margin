export const discussionActions = {
  locateIcon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H4v4m12-4h4v4M4 17v4h4m12-4v4h-4M7 10h10M7 14h7"/></svg>',
  archiveIcon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8v12h14V8M3 4h18v4H3zM9 12h6"/></svg>',
  restoreIcon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v8h16v-8M3 9v3h5m8 0h5V9M12 15V3m-4 4 4-4 4 4"/></svg>',
  forkIcon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3v12a5 5 0 0 0 5 5h5M7 8h5a5 5 0 0 0 5-5"/></svg>',
  buttons({ compactHints = false } = {}) {
    return [
      ['locate', 'Locate', 'Locate passage', this.locateIcon],
      ['fork', 'Fork', 'Fork conversation', this.forkIcon],
      ['archive', 'Archive', 'Archive', this.archiveIcon],
    ].map(([action, hint, label, icon]) => {
      const tooltip = compactHints ? `data-hint="${hint}"` : `title="${label}"`;
      return `<button data-action="${action}" type="button" aria-label="${label}" ${tooltip}>${icon}</button>`;
    }).join('');
  },
  get panelButton() {
    return '<button data-action="panel" type="button" aria-label="Open in side panel" title="Open in side panel"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M6 12h6m-3-3 3 3-3 3"/></svg></button>';
  },
  styles: '.discussion-actions{display:flex;gap:2px;flex:none;padding-right:6px}.discussion-actions button{display:flex;align-items:center;justify-content:center;width:28px;height:28px;padding:5px;border:0;border-radius:6px;background:transparent;color:#526c43}.discussion-actions button:hover{background:#eaf1e1}.discussion-actions button:disabled{opacity:.5;cursor:default}.discussion-actions button:focus-visible{outline:2px solid #88a86b;outline-offset:-2px}.discussion-actions svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}',
};
