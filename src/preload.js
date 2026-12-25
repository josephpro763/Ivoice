const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch) => (fn) => ipcRenderer.on(ch, (_e, d) => fn(d));

contextBridge.exposeInMainWorld('ivoice', {
  init: call('init'), set: call('set'),
  chooseFolder: call('choose-folder'), openFolder: call('open-folder'),
  save: call('save'), saveAs: call('save-as'),
  list: call('list'), read: call('read'), reveal: call('reveal'), trash: call('trash'),
  busy: call('busy'),
  updateCheck: call('update-check'), updateInstall: call('update-install'), updateLater: call('update-later'),
  onUpdate: on('update'), onToggleRecord: on('toggle-record'),
});
