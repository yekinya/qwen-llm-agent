# 기여 방법

기본 브랜치는 `develop`입니다. 수정하려면 최신 `develop`에서 `feature/<작업명>`을 만드세요.

```sh
git fetch origin
git switch -c feature/example origin/develop
# 변경과 테스트를 마친 뒤 커밋합니다.
git push -u origin feature/example
```

- 저장소에 쓰기 권한이 있는 협업자는 `feature/` 아래에서만 브랜치를 만들고 변경할 수 있습니다. 그 외 기여자는 포크에서 작업하세요.
- 변경 사항은 `develop`을 대상으로 풀 리퀘스트를 엽니다. 검증 방법과 결과를 본문에 적습니다. 저장소 소유자가 검토하고 병합합니다.
- 배포할 때 소유자가 이 저장소의 `develop`에서 `main`으로 풀 리퀘스트를 엽니다. 직접 푸시와 강제 푸시는 허용하지 않습니다. 포크의 동명 브랜치는 검사에 실패합니다.
- 모델 가중치, 비밀값, 대화·도구 기록, 빌드 결과, 다른 프로젝트의 작업 파일은 커밋하지 마세요.
