# AirDrop 플러그인

파일과 링크를 근처 Apple 기기로 AirDrop 한다. macOS 공유 시트의 AirDrop 창이 열리고, 오너가 받을 기기를 고른다.

```sh
qwen airdrop 파일1 [파일2] [https://링크]
```

- 원본: [vldmrkl/airdrop-cli](https://github.com/vldmrkl/airdrop-cli) 커밋 `8bb7d64c9f9ce1166405aa5b9a11f00dcc466ea0`, MIT 라이선스 (`source/LICENSE`)
- `bin/airdrop`이 없으면 처음 실행할 때 `build.sh`로 빌드한다 (Xcode 명령행 도구 필요).
- 2026-12-18 q-tools 세션이 요청(20261218-101157)으로 받아 빌드한 것을 하네스 플러그인으로 옮겼다.
