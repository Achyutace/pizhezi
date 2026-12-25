// prebuild 时往 android/app/build.gradle 末尾注入 release 签名配置（android/ 是生成的，手改会被覆盖）。
// 签名信息只在 gradle 执行时从环境变量读，不写进生成的文件：
//   PZ_KEYSTORE            keystore 文件路径
//   PZ_KEY_ALIAS           别名
//   PZ_KEYSTORE_PASSWORD   keystore 密码
//   PZ_KEY_PASSWORD        key 密码
// 构建任何 release 任务时缺一项就直接失败，不回退到 debug 签名（scripts/build-apk.sh 负责设置）。
const { withAppBuildGradle } = require('expo/config-plugins');

const MARK = '// pizhezi: release signing (plugins/withReleaseSigning.js)';
const SNIPPET = `
${MARK}
def pzSign = ['PZ_KEYSTORE', 'PZ_KEY_ALIAS', 'PZ_KEYSTORE_PASSWORD', 'PZ_KEY_PASSWORD'].collectEntries { [(it): System.getenv(it)] }
android {
    signingConfigs {
        pizheziRelease {
            if (pzSign.values().every { it }) {
                storeFile file(pzSign.PZ_KEYSTORE)
                keyAlias pzSign.PZ_KEY_ALIAS
                storePassword pzSign.PZ_KEYSTORE_PASSWORD
                keyPassword pzSign.PZ_KEY_PASSWORD
            }
        }
    }
    buildTypes { release { signingConfig signingConfigs.pizheziRelease } }
}
gradle.taskGraph.whenReady { graph ->
    if (graph.allTasks.any { it.project == project && it.name.toLowerCase().contains('release') }) {
        def missing = pzSign.findAll { !it.value }.keySet()
        if (missing) throw new GradleException("release 构建缺少签名环境变量：\${missing.join(', ')}（见 docs/自动更新.md，不回退到 debug 签名）")
        if (!file(pzSign.PZ_KEYSTORE).isFile()) throw new GradleException("PZ_KEYSTORE 指向的文件不存在：\${pzSign.PZ_KEYSTORE}")
    }
}
`;

module.exports = (config) => withAppBuildGradle(config, (cfg) => {
  if (cfg.modResults.language !== 'groovy') throw new Error('withReleaseSigning 只支持 groovy 的 build.gradle');
  if (!cfg.modResults.contents.includes(MARK)) cfg.modResults.contents += SNIPPET;
  return cfg;
});
