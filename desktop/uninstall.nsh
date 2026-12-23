; The app registers overprint:// links when it runs (main.ts); take that away with it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\overprint"
  ${endIf}
!macroend
