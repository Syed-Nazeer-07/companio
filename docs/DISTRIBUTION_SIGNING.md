# Companio Windows Code Signing & SmartScreen Guide

Windows displays **Microsoft Defender SmartScreen ("Windows protected your PC")** for newly released or unsigned NSIS installers downloaded over the internet. Companio **never** disables, bypasses, or weakens Windows SmartScreen or Defender protections.

Instead, Companio relies strictly on legitimate free/open-source distribution channels and verifiable cryptographic file integrity.

## 1. Legitimate Free Distribution & Signing Options Investigated

### A. SignPath Foundation (Free Code Signing for Qualifying Open-Source Projects)
- **What it provides**: Free Authenticode code signing certificates issued via the non-profit [SignPath Foundation](https://signpath.org/foundation).
- **Eligibility & Governance Requirements**:
  - The repository must have a recognized OSI-approved open-source license (Companio uses `MIT`).
  - Builds must be produced cleanly and reproducibly by automated CI/CD (GitHub Actions) rather than developer laptops, using SignPath GitHub Actions integration.
  - Project maintainers must complete SignPath Foundation application approval, configure approver separation rules, and publish an explicit code-signing privacy policy / attribution notice.
- **Status for Companio**: Not yet enrolled; requires maintainer identity verification and SignPath Foundation application review before release artifacts can be signed through GitHub Actions.

### B. Microsoft Store (Store-Managed MSIX Signing)
- **What it provides**: Apps packaged as MSIX and published through the **Microsoft Store (Partner Center)** are cryptographically signed by Microsoft with a trusted Microsoft Store signature upon certification, eliminating SmartScreen warnings for Store installs without purchasing an EV/OV code-signing certificate.
- **Individual Developer Fee / Requirements**:
  - Microsoft ended the one-time $19 registration fee for **individual developers** in supported regions under the updated Microsoft Store individual developer onboarding program (company/organization accounts still require verification).
  - Packaging Companio for the Store requires producing a clean `.msix` / `appx` target in `electron-builder`, declaring restricted capabilities accurately (e.g., loopback local AI runtime, optional Screen Awareness/WinRT OCR, microphone access), and passing Store Certification review.
- **Status for Companio**: Planned for stable `1.1.0` graduation after preview RC validation concludes; NSIS installers remain the GitHub Releases preview channel.

### C. Self-Signed Certificates (Excluded)
- Purchasing paid EV/OV certificates or bundling custom self-signed root CAs into installers is intentionally avoided — self-signed root installation lowers OS trust hygiene and triggers harsher security alerts.

## 2. Current Preview Mitigation (SHA-256 Checksums + Reproducible CI)
For preview releases (e.g., `v1.1.0-rc.39`) built on GitHub Actions from public source:
- The two Windows executables are published as `Companio-Setup-<version>-arm64.exe` and `Companio-Setup-<version>-x64.exe`; their SHA-256 checksums are included in the GitHub release notes.
- Downloaded managed runtimes (`llama.cpp`, `whisper.cpp`) and GGUF models use pinned HTTPS release URLs and strict **SHA-256 verification before activation** inside `%APPDATA%\companio\`.
- Users verifying an unsigned preview build can inspect the SHA-256 digest via PowerShell (`Get-FileHash`) against the matching architecture’s checksum in the release notes before installing.
