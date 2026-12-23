const apps = [];
export const initializeApp = (o, name = '[DEFAULT]') => { const a = { options: o, name }; apps.push(a); return a; };
export const getApps = () => apps;
export const getApp = (n = '[DEFAULT]') => apps.find((a) => a.name === n);
