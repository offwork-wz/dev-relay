# Dev Relay

**노트북은 집에 두고 가세요, 휴대폰 속 Discord에서 개발을 이어가세요.**

 휴대폰 속 Discord에서 프로젝트 상태를 확인하고, Codex에 코드 분석이나 수정을 요청할 수 있습니다. 승인한 수정은 샌드박스(Window MXC) 안에서 진행되고, 변경사항은 검토할 수 있도록 Discord 응답으로 돌아옵니다.

## 무엇을 할 수 있나요?

| Discord 명령 | 동작 |
| --- | --- |
| `/status` | 등록된 프로젝트의 현재 브랜치와 작업 트리 상태를 조회합니다. |
| `/ai analyze` | 등록된 프로젝트를 읽기 전용으로 분석합니다. 같은 서버·채널·사용자·프로젝트의 후속 요청은 이전 대화 세션을 이어갑니다. |
| `/ai new` | 다음 분석을 새 대화 세션에서 시작합니다. |
| `/ai fix` | 기준 커밋과 수정 요청을 보여줍니다. 요청자가 2분 안에 승인하면 별도 Git worktree에서 수정하고 요약과 변경이 있을 때 `changes.diff`를 반환합니다. |

예를 들어 `/ai analyze`의 `task`에 **“Discord 명령이 들어오면 어떤 서비스가 Git 상태를 조회하는지 설명해줘”**라고 입력할 수 있습니다. 수정 결과는 비공개 응답에서 검토한 뒤 직접 적용할 수 있습니다.

## 요청이 흐르는 방식

```text
Discord → NestJS → 서버·사용자 인가
                       ├─ /status     → Git CLI
                       ├─ /ai analyze → 읽기 전용 Codex 세션
                       └─ /ai fix     → 요청자 승인 → 별도 worktree의 Codex
                                                        ↓
                                                  요약 및 변경 diff
```

- Discord 서버 ID와 사용자 ID를 확인한 뒤 서버 설정에 등록된 프로젝트 경로 하나를 사용합니다.
- Codex는 한 번에 한 요청을 처리하며, 실행 제한 시간은 2분입니다. 분석 세션 연결은 NestJS 메모리에 보관되므로 서버를 재시작하면 다음 요청에서 새 대화가 시작됩니다.
- 수정은 승인 화면에 표시된 Git 커밋을 기준으로 수행합니다. 작업이 끝나면 임시 worktree를 정리하고, 원래 체크아웃에는 변경을 적용하지 않습니다.
- Windows에서는 MXC 샌드박스를 사용합니다. 분석은 프로젝트 작업 공간에 읽기 권한만 부여하고, 수정은 별도 worktree에 쓰기 권한을 부여합니다. 권한 프로필은 환경 파일 패턴과 작업 공간 밖 접근을 제한합니다.

## 로컬 실행

현재 검증 환경은 **Windows + Git Bash**입니다. Node.js 26, npm, Git, 로그인된 Codex CLI, MXC를 지원하는 Windows가 필요합니다. Discord 테스트 서버에 봇을 설치하고 `bot`, `applications.commands` 권한 범위를 설정합니다.

```bash
npm ci
cp -n .env.example .env
```

프로젝트 루트의 `.env`에 아래 값을 채웁니다.

| 환경변수 | 설정값 |
| --- | --- |
| `DISCORD_BOT_TOKEN` | Discord Developer Portal에서 발급한 봇 토큰 |
| `DISCORD_GUILD_ID` | 명령을 등록할 테스트 서버 ID |
| `DISCORD_ALLOWED_USER_ID` | 명령을 실행할 수 있는 Discord 사용자 ID |
| `STATUS_PROJECT_PATH` | 조회·분석·수정 대상으로 등록할 Git 저장소 루트의 절대 경로 |
| `CODEX_EXECUTABLE` | Codex 실행 파일 자체의 절대 경로. Windows에서는 `codex.exe` |

실제 토큰은 Git에서 제외되는 `.env`에 보관합니다.

```bash
codex login status
npm run start:dev
```

Discord 명령 등록 로그가 표시되면 테스트 서버에서 `/status`를 실행합니다. 로컬에서도 Git 조회를 확인할 수 있습니다.

```bash
curl -fsS http://127.0.0.1:3000/status
```

## 수정 기능 검증 현황

- `npm run build` 성공.
- 임시 Git 저장소와 모의 Codex 어댑터를 사용한 로컬 시나리오에서 승인 범위·만료·일회성,
  기준 커밋의 별도 worktree, 수정/새 파일 diff, 원본 미커밋 변경 보존, 동시 실행 거부,
  타임아웃·실패 시 작업 공간 정리를 확인했습니다.
- 실제 Discord 승인 버튼과 Codex MXC를 함께 사용하는 종단 실행은 아직 확인하지 않았습니다.
- 기존 `npm test`는 `AppController` 테스트 모듈의 `ProjectStatusService` 누락으로 실패합니다.
  해당 테스트 설정은 기존 main에도 동일하며 이 변경에서 수정하지 않았습니다.

## 기술 스택

| 영역 | 기술 |
| --- | --- |
| 런타임과 언어 | Node.js 26 · TypeScript 6 · ESM |
| 애플리케이션 | NestJS 12 · discord.js 14 · Discord Gateway |
| 로컬 실행 | Codex CLI · Git CLI · Git worktree |
| 개발 도구 | Vitest · Supertest · Oxlint · Prettier |
| PR 리뷰 | CodeRabbit |
