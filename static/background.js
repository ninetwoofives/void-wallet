// Auto-lock: drop the unlocked session once its time is up.
const check = async () => {
  const { s } = await chrome.storage.session.get('s');
  if (s && s.until < Date.now()) await chrome.storage.session.remove('s');
};
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('autolock', { periodInMinutes: 1 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('autolock', { periodInMinutes: 1 }));
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'autolock') check(); });
