# 공통 브랜딩

`brand.json`에서 제품명(`name`), 짧은 이름(`shortName`), 강조색(`accent`)과 앱별 이름·색을 관리한다.
이름을 바꿀 때는 앱 ID를 유지하고 표시할 이름만 고친다. 대표 앱은 `apps.agent.name`도 함께 바꾼다.

`logo.svg`는 한 색으로 쓸 수 있는 공통 표지다. `build-icons.mjs`가 `apps/<id>.svg`의 배지에 이 표지를 넣고 `{{from}}`과 `{{to}}`를 앱별 색으로 바꾼다.

## 생성과 검증

Node.js 22와 `@resvg/resvg-js`가 설치된 `branding/`에서 실행한다.

```sh
node build-icons.mjs                   # 전체 앱
node build-icons.mjs documents hangul  # 문서 창 두 종류만
node --test branding.test.mjs
```

`dist/<id>/`에 16·32·64·128·256·512·1024px PNG와 64px `favicon.png`가 생긴다. macOS에서는 `iconutil`로 `icon.icns`도 만든다. 샌드박스에서 `Invalid Iconset`이 발생하면 같은 PNG를 ICNS에 직접 담는다. 생성물은 Git에서 제외한다.

`brand.mjs`의 `brand()`는 현재 설정을, `appIcon('mail', 128)`은 생성된 PNG의 절대 경로를 반환한다. 크기 대신 `'icns'`나 `'favicon'`도 쓸 수 있다.

## 앱별 적용

| 앱 ID | 적용 위치 |
| --- | --- |
| `mail` | `plugins/mail/build.sh`가 빌드 전에 `src-tauri/icons/`로 복사한다. Windows용 `icon.ico`는 유지한다. |
| `documents` | 오피스 창과 기본 문서 뷰어의 `/brand/favicon.png` |
| `hangul` | 한글 문서 창의 `/brand/favicon.png` |
| `contacts`, `calendar` | 각 런처 번들용 아이콘을 생성한다. 런처 연결은 후속 작업이다. |
| `disk`, `agent` | 각 앱에서 사용할 아이콘을 생성한다. 대표 앱은 중앙에도 공통 표지를 쓴다. |

문서 창은 파비콘을 생성하기 전에는 404로 응답한다. 현재 메일 화면에 표시되는 이름은 그대로 유지한다.
