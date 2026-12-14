package studio.polyforge.android;

import android.content.Context;
import android.net.Uri;

import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;

import java.io.File;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.List;

final class ApkBuilder {
    enum Stage {
        PACKAGING,
        SIGNING,
        VERIFYING,
        EXPORTING
    }

    interface ProgressListener {
        void onStage(Stage stage);
    }

    private final Context context;
    private final ProjectStore projectStore;

    ApkBuilder(Context context, ProjectStore projectStore) {
        this.context = context.getApplicationContext();
        this.projectStore = projectStore;
    }

    Result build(String applicationName, String entry, ProgressListener listener) throws Exception {
        String name = applicationName == null ? "" : applicationName.trim();
        if (name.isEmpty()) {
            throw new IllegalArgumentException("Application name is required / 请输入应用名");
        }
        List<String> entries = projectStore.htmlEntries();
        if (!entries.contains(entry)) {
            throw new IllegalArgumentException("Choose an imported HTML launch file / 请选择已导入的 HTML 启动文件");
        }
        ManifestPatcher.validateApplicationName(name);

        File buildDir = new File(context.getCacheDir(), "apk-build-" + System.nanoTime());
        if (!buildDir.mkdirs()) {
            throw new IllegalStateException("Unable to create private build folder / 无法创建私有构建目录");
        }
        File unsigned = new File(buildDir, "unsigned.apk");
        File signed = new File(buildDir, "signed.apk");
        try {
            listener.onStage(Stage.PACKAGING);
            ApkRebuilder.rebuild(context, projectStore.getWwwDir(), entry, name, unsigned);

            listener.onStage(Stage.SIGNING);
            SigningIdentity.Identity identity = SigningIdentity.getOrCreate(context);
            ApkSigner.SignerConfig signer = new ApkSigner.SignerConfig.Builder(
                    "polyforge", identity.privateKey,
                    Collections.singletonList(identity.certificate)).build();
            new ApkSigner.Builder(Collections.singletonList(signer))
                    .setInputApk(unsigned)
                    .setOutputApk(signed)
                    .setV1SigningEnabled(true)
                    .setV2SigningEnabled(true)
                    .setV3SigningEnabled(true)
                    .setV4SigningEnabled(false)
                    .build()
                    .sign();

            listener.onStage(Stage.VERIFYING);
            ApkVerifier.Result verification = new ApkVerifier.Builder(signed).build().verify();
            if (!verification.isVerified()
                    || !verification.isVerifiedUsingV2Scheme()
                    || !verification.isVerifiedUsingV3Scheme()) {
                throw new IllegalStateException("APK v2/v3 verification failed / APK v2/v3 验签失败: "
                        + verification.getErrors());
            }

            listener.onStage(Stage.EXPORTING);
            ApkExporter.Result exported = ApkExporter.export(context, signed, name);
            return new Result(exported.uri, exported.fileName, ManifestPatcher.packageNameFor(name));
        } finally {
            ProjectStore.deleteRecursively(buildDir);
        }
    }

    static final class Result {
        final Uri uri;
        final String fileName;
        final String packageName;

        Result(Uri uri, String fileName, String packageName) {
            this.uri = uri;
            this.fileName = fileName;
            this.packageName = packageName;
        }
    }
}
