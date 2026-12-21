!define EZ_PROGID "EZMarkdown.Document"
!define EZ_VERB "Software\Classes\*\shell\EZ-Markdown"

!macro ezClearDefault EXT
  ReadRegStr $R9 HKCU "Software\Classes\.${EXT}" ""
  ${If} $R9 == "${EZ_PROGID}"
    DeleteRegValue HKCU "Software\Classes\.${EXT}" ""
  ${EndIf}
!macroend

!macro customInstall
  DeleteRegValue HKCU "Software\Classes\${EZ_PROGID}\shell\open" ""
  WriteRegStr HKCU "Software\Classes\${EZ_PROGID}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "${EZ_VERB}" "" "Open with EZ-Markdown"
  WriteRegStr HKCU "${EZ_VERB}" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "${EZ_VERB}\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "${EZ_VERB}"
  !insertmacro ezClearDefault "md"
  !insertmacro ezClearDefault "markdown"
  !insertmacro ezClearDefault "mdown"
  !insertmacro ezClearDefault "mkd"
  !insertmacro ezClearDefault "mkdn"
  !insertmacro ezClearDefault "mdwn"
  !insertmacro ezClearDefault "mdx"
  !insertmacro ezClearDefault "rmd"
  !insertmacro ezClearDefault "qmd"
!macroend
