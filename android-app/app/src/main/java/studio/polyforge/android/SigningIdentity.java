package studio.polyforge.android;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.cert.X509v3CertificateBuilder;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.operator.ContentSigner;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.nio.file.Files;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.RSAKeyGenParameterSpec;
import java.util.Calendar;
import java.util.Date;

import javax.security.auth.x500.X500Principal;

final class SigningIdentity {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS = "polyforge-release-key";
    private static final Object LOCK = new Object();

    private SigningIdentity() {
    }

    static Identity getOrCreate(Context context) throws Exception {
        synchronized (LOCK) {
            KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
            keyStore.load(null);
            File certificateFile = new File(context.getFilesDir(), "release-identity-certificate.der");
            if (keyStore.containsAlias(ALIAS)) {
                PrivateKey privateKey = (PrivateKey) keyStore.getKey(ALIAS, null);
                X509Certificate hardwareCertificate = (X509Certificate) keyStore.getCertificate(ALIAS);
                if (privateKey == null || hardwareCertificate == null || !certificateFile.isFile()) {
                    throw new IOException("Local signing identity is incomplete; clear app data to reset it / 本地签名身份不完整，请清除应用数据后重置");
                }
                byte[] encoded = Files.readAllBytes(certificateFile.toPath());
                X509Certificate certificate = parseCertificate(encoded);
                if (!certificate.getPublicKey().equals(hardwareCertificate.getPublicKey())) {
                    throw new IOException("Saved certificate does not match AndroidKeyStore / 已保存证书与 AndroidKeyStore 不匹配");
                }
                certificate.verify(certificate.getPublicKey());
                return new Identity(privateKey, certificate);
            }

            KeyPairGenerator generator = KeyPairGenerator.getInstance(
                    KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE);
            Date notBefore = new Date(System.currentTimeMillis() - 24L * 60L * 60L * 1000L);
            Calendar calendar = Calendar.getInstance();
            calendar.setTime(notBefore);
            calendar.add(Calendar.YEAR, 30);
            Date notAfter = calendar.getTime();
            X500Principal subject = new X500Principal("CN=PolyForge Local Release");
            generator.initialize(new KeyGenParameterSpec.Builder(ALIAS,
                    KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
                    .setKeySize(3072)
                    .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA512)
                    .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1)
                    .setCertificateSubject(subject)
                    .setCertificateNotBefore(notBefore)
                    .setCertificateNotAfter(notAfter)
                    .setUserAuthenticationRequired(false)
                    .build());
            KeyPair keyPair = generator.generateKeyPair();
            byte[] serialHash = MessageDigest.getInstance("SHA-256")
                    .digest(keyPair.getPublic().getEncoded());
            BigInteger serial = new BigInteger(1, serialHash).abs();
            X500Name name = new X500Name(subject.getName());
            X509v3CertificateBuilder builder = new JcaX509v3CertificateBuilder(
                    name, serial, notBefore, notAfter, name, keyPair.getPublic());
            ContentSigner signer = new JcaContentSignerBuilder("SHA256withRSA")
                    .build(keyPair.getPrivate());
            X509Certificate certificate = parseCertificate(builder.build(signer).getEncoded());
            certificate.verify(certificate.getPublicKey());
            writeAtomically(certificateFile, certificate.getEncoded());
            return new Identity(keyPair.getPrivate(), certificate);
        }
    }

    private static X509Certificate parseCertificate(byte[] encoded) throws Exception {
        return (X509Certificate) CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(encoded));
    }

    private static void writeAtomically(File target, byte[] data) throws IOException {
        File parent = target.getParentFile();
        if (parent == null || (!parent.isDirectory() && !parent.mkdirs())) {
            throw new IOException("Unable to create private identity storage / 无法创建私有身份存储");
        }
        File temporary = new File(parent, target.getName() + ".tmp");
        try (FileOutputStream output = new FileOutputStream(temporary)) {
            output.write(data);
            output.getFD().sync();
        }
        if (!temporary.renameTo(target)) {
            temporary.delete();
            throw new IOException("Unable to save local signing certificate / 无法保存本地签名证书");
        }
    }

    static final class Identity {
        final PrivateKey privateKey;
        final X509Certificate certificate;

        Identity(PrivateKey privateKey, X509Certificate certificate) {
            this.privateKey = privateKey;
            this.certificate = certificate;
        }
    }
}
