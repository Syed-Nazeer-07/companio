!macro customHeader
  ; Native Per-Monitor DPI awareness so setup UI text renders crisply on 150%/200% Windows 11 screens
  ManifestDPIAware true
!macroend

!ifndef BUILD_UNINSTALLER
  !include "LogicLib.nsh"

  !macro customWelcomePage
    !define MUI_WELCOMEPAGE_TITLE "Welcome to Companio Setup"
    !define MUI_WELCOMEPAGE_TEXT "Install Companio, your lightweight, privacy-first Windows 11 desktop companion.$\r$\n$\r$\nCore installation keeps the package compact (~110 MB). When installation completes, Companio's Setup Wizard launches to detect your hardware and optionally install private on-device AI or connect a cloud provider."
    !insertmacro MUI_PAGE_WELCOME
  !macroend

  !macro customPageAfterChangeDir
    !define MUI_FINISHPAGE_TITLE "Companio Core Installed"
    !define MUI_FINISHPAGE_TEXT "Companio has finished installing cleanly. Keep the box checked below to open Companio Intelligence Setup, inspect your hardware, and optionally install private local AI."
    !define MUI_FINISHPAGE_RUN "$INSTDIR\Companio.exe"
    !define MUI_FINISHPAGE_RUN_PARAMETERS "--installer-setup"
    !define MUI_FINISHPAGE_RUN_TEXT "Open Companio Intelligence Setup now"
  !macroend

  !macro customInstall
    CreateDirectory "$APPDATA\companio"
    ClearErrors
    FileOpen $0 "$APPDATA\companio\installer-ai-setup.json" w
    ${IfNot} ${Errors}
      ${If} ${Silent}
        FileWrite $0 '{"mode":"later","recommendedModelId":"qwen2.5-1.5b","installerVersion":"${VERSION}","createdBy":"nsis-installer-silent"}'
      ${Else}
        FileWrite $0 '{"mode":"local_now","recommendedModelId":"qwen2.5-1.5b","installerVersion":"${VERSION}","createdBy":"nsis-installer"}'
      ${EndIf}
      FileClose $0
    ${EndIf}
  !macroend
!endif
