# Releasing

1. Merge `develop` → `release/vX.Y.Z`, update `CHANGELOG.md` and versions.
2. Tag `vX.Y.Z` on `main` **only with owner approval**. The `release-windows` workflow builds the NSIS installer and portable exe and attaches SHA-256 checksums to a **draft** release.
3. Builds are **unsigned** until a code-signing certificate is configured (`CSC_LINK`/`CSC_KEY_PASSWORD` secrets). Windows SmartScreen will warn on unsigned executables ("More info → Run anyway"). Never describe an unsigned build as signed.
