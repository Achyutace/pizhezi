// runtimeVersion 用原生 fingerprint（app.config.js）。每次打包都会改 version / versionCode，
// 默认它们会进 fingerprint；这里跳过版本号。第二项是 @expo/fingerprint 的默认值，写 sourceSkips 时要一并保留。
/** @type {import('expo/fingerprint').Config} */
module.exports = {
  sourceSkips: ['ExpoConfigVersions', 'PackageJsonAndroidAndIosScriptsIfNotContainRun'],
};
