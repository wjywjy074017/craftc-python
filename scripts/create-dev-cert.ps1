param(
    [string]$Subject = 'CraftC Local Development'
)

$ErrorActionPreference = 'Stop'
$rootSubject = "$Subject Root"
$root = Get-ChildItem Cert:\CurrentUser\My |
    Where-Object { $_.Subject -eq "CN=$rootSubject" } |
    Sort-Object NotAfter -Descending |
    Select-Object -First 1

if (-not $root) {
    $root = New-SelfSignedCertificate `
        -Type Custom `
        -Subject "CN=$rootSubject" `
        -KeyAlgorithm RSA `
        -KeyLength 3072 `
        -HashAlgorithm SHA256 `
        -KeyExportPolicy Exportable `
        -KeyUsage CertSign, CRLSign, DigitalSignature `
        -TextExtension @(
            '2.5.29.19={critical}{text}ca=1&pathlength=0'
        ) `
        -CertStoreLocation Cert:\CurrentUser\My `
        -NotAfter (Get-Date).AddYears(5)
}

$leaf = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
    Where-Object { $_.Subject -eq "CN=$Subject" } |
    Sort-Object NotAfter -Descending |
    Select-Object -First 1

if (-not $leaf) {
    $leaf = New-SelfSignedCertificate `
        -Type CodeSigningCert `
        -Subject "CN=$Subject" `
        -Signer $root `
        -KeyAlgorithm RSA `
        -KeyLength 3072 `
        -HashAlgorithm SHA256 `
        -KeyExportPolicy Exportable `
        -TextExtension @(
            '2.5.29.37={text}1.3.6.1.5.5.7.3.3'
        ) `
        -CertStoreLocation Cert:\CurrentUser\My `
        -NotAfter (Get-Date).AddYears(3)
}

$rootStore = New-Object System.Security.Cryptography.X509Certificates.X509Store(
    'Root',
    'CurrentUser'
)
$publisherStore = New-Object System.Security.Cryptography.X509Certificates.X509Store(
    'TrustedPublisher',
    'CurrentUser'
)
try {
    $rootStore.Open('ReadWrite')
    $publisherStore.Open('ReadWrite')
    if (-not ($rootStore.Certificates | Where-Object Thumbprint -eq $root.Thumbprint)) {
        $rootStore.Add($root)
    }
    if (-not ($publisherStore.Certificates | Where-Object Thumbprint -eq $leaf.Thumbprint)) {
        $publisherStore.Add($leaf)
    }
} finally {
    $rootStore.Close()
    $publisherStore.Close()
}

[PSCustomObject]@{
    Subject = $leaf.Subject
    Thumbprint = $leaf.Thumbprint
    NotAfter = $leaf.NotAfter
    TrustScope = 'CurrentUser'
} | Format-List
