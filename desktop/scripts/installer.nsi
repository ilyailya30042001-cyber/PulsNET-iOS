; Установщик PulsNET для Windows (NSIS 3). Собирается из scripts/pack-win.js:
;   makensis -DVERSION=1.1.0 -DSRC=<папка PulsNET> -DOUTFILE=<PulsNET-Setup.exe> -DICON=<icon.ico> installer.nsi
; Ставится в профиль пользователя — права администратора не нужны.

Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP "PulsNET"
!define EXE "PulsNET.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PulsNET"

Name "${APP}"
Caption "Установка ${APP} ${VERSION}"
BrandingText "${APP} ${VERSION}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\PulsNET"
InstallDirRegKey HKCU "Software\PulsNET" "InstallDir"
RequestExecutionLevel user

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1049 "ProductName" "PulsNET"
VIAddVersionKey /LANG=1049 "FileDescription" "Установка PulsNET"
VIAddVersionKey /LANG=1049 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1049 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1049 "CompanyName" "PulsNET"
VIAddVersionKey /LANG=1049 "LegalCopyright" "PulsNET"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Установка PulsNET ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "PulsNET — браузер мастерской: вкладки, кнопка CRM, блокировка рекламы, VPN и терминал с SSH.$\r$\n$\r$\nПрограмма ставится только для текущего пользователя, права администратора не нужны.$\r$\n$\r$\nЕсли PulsNET сейчас открыт, он будет закрыт. Закладки, история и настройки сохранятся."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить PulsNET"
!define MUI_COMPONENTSPAGE_NODESC

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

Section "PulsNET (обязательно)" SecMain
  SectionIn RO
  ; запущенный PulsNET (и его VPN-ядро) держит файлы — закрываем
  nsExec::Exec 'taskkill /f /t /im ${EXE}'
  Sleep 800
  ; раньше браузер назывался Sail: убираем старую программу, её ярлыки и записи (закладки и настройки остаются)
  nsExec::Exec 'taskkill /f /t /im Sail.exe'
  ReadRegStr $0 HKCU "Software\Sail" "InstallDir"
  StrCmp $0 "" +3
    StrCmp $0 "$INSTDIR" +2
      RMDir /r "$0"
  Delete "$SMPROGRAMS\Sail.lnk"
  Delete "$DESKTOP\Sail.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Sail"
  DeleteRegKey HKCU "Software\Sail"
  DeleteRegKey HKCU "Software\Classes\SailHTML"
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Sail"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Sail"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Sail"
  Sleep 800
  SetOutPath "$INSTDIR"
  ; старые файлы программы убираем, чтобы не осталось лишнего от прошлой версии
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateShortcut "$SMPROGRAMS\PulsNET.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "Браузер PulsNET"

  WriteRegStr HKCU "Software\PulsNET" "InstallDir" "$INSTDIR"
  ; «Установка и удаление программ»
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "PulsNET"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "PulsNET"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"

  ; PulsNET можно выбрать браузером по умолчанию: Параметры → Приложения → Приложения по умолчанию
  WriteRegStr HKCU "Software\Classes\PulsNETHTML" "" "Веб-страница PulsNET"
  WriteRegStr HKCU "Software\Classes\PulsNETHTML\DefaultIcon" "" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "Software\Classes\PulsNETHTML\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET" "" "PulsNET"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\DefaultIcon" "" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\shell\open\command" "" '"$INSTDIR\${EXE}"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\Capabilities" "ApplicationName" "PulsNET"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\Capabilities" "ApplicationDescription" "Браузер мастерской: CRM, блокировка рекламы, VPN, терминал"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\Capabilities" "ApplicationIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\Capabilities\URLAssociations" "http" "PulsNETHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\Capabilities\URLAssociations" "https" "PulsNETHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\Capabilities\FileAssociations" ".html" "PulsNETHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\Capabilities\FileAssociations" ".htm" "PulsNETHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\PulsNET\Capabilities\StartMenu" "StartMenuInternet" "PulsNET"
  WriteRegStr HKCU "Software\RegisteredApplications" "PulsNET" "Software\Clients\StartMenuInternet\PulsNET\Capabilities"
SectionEnd

Section "Ярлык на рабочем столе" SecDesktop
  CreateShortcut "$DESKTOP\PulsNET.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "Браузер PulsNET"
SectionEnd

Section /o "Запускать вместе с Windows" SecAutorun
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "PulsNET" '"$INSTDIR\${EXE}"'
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /f /t /im ${EXE}'
  Sleep 800
  Delete "$SMPROGRAMS\PulsNET.lnk"
  Delete "$DESKTOP\PulsNET.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\PulsNET"
  DeleteRegKey HKCU "Software\Classes\PulsNETHTML"
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\PulsNET"
  DeleteRegValue HKCU "Software\RegisteredApplications" "PulsNET"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "PulsNET"
  IfSilent done
  MessageBox MB_YESNO|MB_ICONQUESTION "Удалить также закладки, историю, сохранённые VPN-ключи и настройки PulsNET?" /SD IDNO IDNO done
    ; папка данных осталась от прежнего названия (Sail)
    RMDir /r "$APPDATA\Sail"
  done:
SectionEnd
