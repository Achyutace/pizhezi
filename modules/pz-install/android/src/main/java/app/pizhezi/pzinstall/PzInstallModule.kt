package app.pizhezi.pzinstall

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 应用内更新：下载新版 APK 到私有缓存目录（带进度、校验大小与 SHA-256），再调起系统安装器。
 * 流程：canInstall → （没权限）openInstallSettings → download → install。
 * 所有失败都抛带原因的异常交给 JS 展示，不做静默回退。说明见 docs/自动更新.md。
 */
class PzInstallModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val cancelled = AtomicBoolean(false)
  private val downloading = AtomicBoolean(false)

  private fun apkFile(): File = File(File(context.cacheDir, "pz-update"), "update.apk")

  override fun definition() = ModuleDefinition {
    Name("PzInstall")
    Events("onProgress")

    /** 系统是否已允许本 App 安装未知应用（Android 8+ 才有这个开关，更早的系统恒为 true） */
    Function("canInstall") {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()
    }

    /** 打开系统「安装未知应用」授权页（直接定位到本 App） */
    Function("openInstallSettings") {
      val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }

    Function("cancelDownload") { cancelled.set(true) }

    /**
     * 下载并校验。expectedSha256 / expectedSize 必填：对不上就删除文件并报错。
     * 进度通过 onProgress 事件 { received, total } 上报（total 以 expectedSize 为准）。
     */
    AsyncFunction("download") { url: String, expectedSha256: String, expectedSize: Long ->
      if (!downloading.compareAndSet(false, true)) throw PzInstallException("已有一个下载正在进行。")
      cancelled.set(false)
      val file = apkFile()
      try {
        file.parentFile?.mkdirs()
        file.delete()
        downloadTo(url, file, expectedSha256.lowercase(), expectedSize)
      } catch (e: Throwable) {
        file.delete()
        throw if (e is CodedException) e else PzInstallException("下载失败：${e.message ?: e.javaClass.simpleName}")
      } finally {
        downloading.set(false)
      }
    }

    /** 调起系统安装器：先确认文件是本 App 的更高版本安装包，再交给系统。 */
    Function("install") {
      val file = apkFile()
      if (!file.isFile) throw PzInstallException("安装包不存在，请重新下载。")
      val pm = context.packageManager
      val archive = pm.getPackageArchiveInfo(file.absolutePath, 0)
        ?: throw PzInstallException("下载的文件不是有效的安装包。")
      if (archive.packageName != context.packageName) {
        throw PzInstallException("安装包不属于本应用（${archive.packageName}）。")
      }
      val installed = pm.getPackageInfo(context.packageName, 0)
      val installedCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) installed.longVersionCode else @Suppress("DEPRECATION") installed.versionCode.toLong()
      val newCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) archive.longVersionCode else @Suppress("DEPRECATION") archive.versionCode.toLong()
      if (newCode <= installedCode) throw PzInstallException("安装包版本（$newCode）不高于当前版本（$installedCode）。")
      val uri = FileProvider.getUriForFile(context, "${context.packageName}.pz-install-files", file)
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(intent)
      } catch (e: Exception) {
        throw PzInstallException("无法调起系统安装器：${e.message ?: e.javaClass.simpleName}")
      }
    }
  }

  private fun downloadTo(url: String, file: File, sha256: String, expectedSize: Long) {
    if (!Regex("[0-9a-f]{64}").matches(sha256)) throw PzInstallException("校验值格式无效。")
    if (expectedSize <= 0) throw PzInstallException("安装包大小信息无效。")
    val http = URL(url).openConnection() as HttpURLConnection
    try {
      http.instanceFollowRedirects = true
      http.connectTimeout = 15_000
      http.readTimeout = 30_000
      val code = http.responseCode
      if (code != 200) throw PzInstallException("服务器返回 $code。")
      val length = http.contentLengthLong
      if (length > 0 && length != expectedSize) {
        throw PzInstallException("安装包大小与清单不一致（服务器 $length，清单 $expectedSize），可能正在发布新版，请稍后重试。")
      }
      val digest = MessageDigest.getInstance("SHA-256")
      var received = 0L
      var lastEmit = 0L
      http.inputStream.use { input ->
        file.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            if (cancelled.get()) throw PzInstallException("下载已取消。")
            val n = input.read(buffer)
            if (n == -1) break
            output.write(buffer, 0, n)
            digest.update(buffer, 0, n)
            received += n
            if (received > expectedSize) throw PzInstallException("下载内容超出清单大小。")
            val now = System.currentTimeMillis()
            if (now - lastEmit >= 200) {
              lastEmit = now
              sendEvent("onProgress", mapOf("received" to received, "total" to expectedSize))
            }
          }
        }
      }
      if (received != expectedSize) throw IOException("下载不完整（$received / $expectedSize 字节），请检查网络后重试。")
      sendEvent("onProgress", mapOf("received" to received, "total" to expectedSize))
      val actual = digest.digest().joinToString("") { "%02x".format(it) }
      if (actual != sha256) throw PzInstallException("安装包校验失败（SHA-256 不一致），文件已删除，请重试。")
    } finally {
      http.disconnect()
    }
  }
}

internal class PzInstallException(message: String) : CodedException(message)
