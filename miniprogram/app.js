const config = require('./app.config');

App({
  globalData: { config },
  onLaunch() {
    if (config.mode === 'cloud' && config.cloudEnv && wx.cloud) {
      wx.cloud.init({ env: config.cloudEnv, traceUser: false });
    }
  }
});
