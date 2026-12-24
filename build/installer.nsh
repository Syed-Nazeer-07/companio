!macro customHeader
  ; Native Per-Monitor DPI awareness so setup UI text renders crisply on 150%/200% Windows 11 screens
  ManifestDPIAware true
!macroend

!ifndef BUILD_UNINSTALLER
  !include "LogicLib.nsh"

  !macro customWelcomePage
    !define MUI_WELCOMEPAGE_TITLE "Welcome to Companio Setup"
    !define MUI_WELCOMEPAGE_TEXT "Install Companio for Windows 11.$\r$\n$\r$\nYour settings and downloaded models are kept when upgrading. After installation, choose an optional local AI model and test your microphone in the guided setup."
    !insertmacro MUI_PAGE_WELCOME
  !macroend

  !macro customPageAfterChangeDir
    !define MUI_FINISHPAGE_TITLE "Companio Installed"
    !define MUI_FINISHPAGE_TEXT "Companio is installed. Launch the app to finish setup. AI model downloads are optional and are not part of this installer."
    !define MUI_FINISHPAGE_RUN "$INSTDIR\Companio.exe"
    !define MUI_FINISHPAGE_RUN_PARAMETERS "--installer-setup"
    !define MUI_FINISHPAGE_RUN_TEXT "Launch Companio"
  !macroend

  !macro customInstall
    CreateDirectory "$APPDATA\companio"
    ; Preserve a previous pending setup on reinstall. A download alone does
    ; not mean that the user completed onboarding.
    ${If} ${FileExists} "$APPDATA\companio\installer-ai-setup.json"
      Goto companio_manifest_done
    ${EndIf}
    StrCpy $R9 "false"
    ${If} ${FileExists} "$APPDATA\companio\setup-complete.json"
    ${OrIf} ${FileExists} "$APPDATA\companio\managed-ai\config.json"
    ${OrIf} ${FileExists} "$APPDATA\companio\companio_history_v1.json"
    ${OrIf} ${FileExists} "$APPDATA\companio\companio_memory_v1.json"
      StrCpy $R9 "true"
    ${EndIf}
    ClearErrors
    FileOpen $0 "$APPDATA\companio\installer-ai-setup.json.tmp" w
    ${IfNot} ${Errors}
      ${If} ${Silent}
        FileWrite $0 '{"mode":"later","isUpgrade":$R9,"recommendedModelId":"qwen2.5-1.5b","installerVersion":"${VERSION}","createdBy":"nsis-installer-silent"}'
      ${Else}
        FileWrite $0 '{"mode":"local_now","isUpgrade":$R9,"recommendedModelId":"qwen2.5-1.5b","installerVersion":"${VERSION}","createdBy":"nsis-installer"}'
      ${EndIf}
      FileClose $0
      Rename "$APPDATA\companio\installer-ai-setup.json.tmp" "$APPDATA\companio\installer-ai-setup.json"
    ${EndIf}
    companio_manifest_done:
  !macroend
!endif
