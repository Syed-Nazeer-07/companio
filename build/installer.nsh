!macro customHeader
  ; Native Per-Monitor DPI awareness so setup UI text renders crisply on 150%/200% Windows 11 screens
  ManifestDPIAware true
!macroend

!ifndef BUILD_UNINSTALLER
  !include "LogicLib.nsh"

  !macro customWelcomePage
    !define MUI_WELCOMEPAGE_TITLE "Welcome to Companio Setup"
    !define MUI_WELCOMEPAGE_TEXT "Install Companio, your lightweight, privacy-first Windows 11 desktop companion.$\r$\n$\r$\nExisting settings, downloaded AI models, memories, and credentials are preserved automatically when upgrading. First-time installations open the guided setup after completion."
    !insertmacro MUI_PAGE_WELCOME
  !macroend

  !macro customPageAfterChangeDir
    !define MUI_FINISHPAGE_TITLE "Companio Installed"
    !define MUI_FINISHPAGE_TEXT "Companio installation is complete."
    !define MUI_FINISHPAGE_RUN "$INSTDIR\Companio.exe"
    !define MUI_FINISHPAGE_RUN_PARAMETERS "--installer-setup"
    !define MUI_FINISHPAGE_RUN_TEXT "Launch Companio"
  !macroend

  !macro customInstall
    CreateDirectory "$APPDATA\companio"
    StrCpy $R9 "false"
    ${If} ${FileExists} "$APPDATA\companio\managed-ai\config.json"
    ${OrIf} ${FileExists} "$APPDATA\companio\companio_history_v1.json"
    ${OrIf} ${FileExists} "$APPDATA\companio\companio_memory_v1.json"
      StrCpy $R9 "true"
    ${EndIf}
    ClearErrors
    FileOpen $0 "$APPDATA\companio\installer-ai-setup.json" w
    ${IfNot} ${Errors}
      ${If} ${Silent}
        FileWrite $0 '{"mode":"later","isUpgrade":$R9,"recommendedModelId":"qwen2.5-1.5b","installerVersion":"${VERSION}","createdBy":"nsis-installer-silent"}'
      ${Else}
        FileWrite $0 '{"mode":"local_now","isUpgrade":$R9,"recommendedModelId":"qwen2.5-1.5b","installerVersion":"${VERSION}","createdBy":"nsis-installer"}'
      ${EndIf}
      FileClose $0
    ${EndIf}
  !macroend
!endif
