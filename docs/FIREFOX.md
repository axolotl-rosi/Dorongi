# Firefox에서 Dorongi 설치하기

## 정식 설치

[Firefox 부가 기능 스토어](https://addons.mozilla.org/ko/firefox/addon/dorongi/)에서 설치할 수 있습니다. 스토어 버전은 심사 일정에 따라 GitHub 릴리스보다 늦게 반영될 수 있습니다.

## 개발 패키지

[v5.10.27 릴리스](https://github.com/axolotl-rosi/Dorongi/releases/tag/v5.10.27)에서 `Dorongi-firefox.zip`을 받으세요. 저장소 루트의 `manifest.json`과 `Dorongi.zip`은 Chrome/Edge용이므로 Firefox에서는 브라우저에 맞게 생성된 패키지를 사용해야 합니다.

PC Firefox에서는 ZIP을 풀고 `about:debugging#/runtime/this-firefox`에서 **임시 부가 기능 로드**를 눌러 해당 폴더의 `manifest.json`을 선택합니다. 임시 설치는 브라우저를 재시작하면 제거됩니다.

Android Firefox의 개발 설치는 Android USB 디버깅과 Firefox의 USB 원격 디버깅을 모두 켜고, PC의 ADB와 Mozilla `web-ext`로 진행합니다. 이 버전은 실제 Android Firefox에서 임시 설치와 시작 화면 표시를 확인했습니다. 개발 ZIP은 서명된 영구 설치 XPI가 아니며, 일반 사용자의 영구 설치에는 스토어 배포를 권장합니다. 자세한 절차는 [Mozilla 공식 Android 확장 개발 안내](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/)를 참고하세요.

Firefox 확장 ID는 `dorongi@axolotl-rosi`입니다. Chrome/Edge와 VM·렌더러 코드는 공유하고 Firefox manifest와 브라우저 API 어댑터를 사용합니다. Firefox/Android의 파일 입력·음원·포인터 및 콘텐츠 보안 정책은 데스크톱 Chrome과 차이가 있어, 모든 작품의 동일 동작을 보장하지는 않습니다.
