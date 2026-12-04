# 영수증 지출 증빙 정리 웹앱

Windows 11에서 실행하는 로컬 우선 영수증 검토 앱입니다. 사진은 먼저 로컬 PaddleOCR로 읽고, 사람이 수정·확인합니다. Gemini는 외부 전송에 동의하고 검증 버튼을 눌렀을 때만 선택적으로 호출합니다.

## 필요한 프로그램

- Windows 11 64-bit
- Python 3.13 64-bit (이 프로젝트에서 CPU OCR 설치/추론을 확인한 버전)
- VS Code (선택)

## Windows PowerShell 설치

PowerShell에서 이 프로젝트 폴더로 이동합니다. 처음 한 번 아래 순서대로 실행합니다.

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install paddlepaddle==3.2.0 -i https://www.paddlepaddle.org.cn/packages/stable/cpu/
python -m pip install -r requirements.txt
python -m pip check
```

PowerShell이 스크립트 실행을 차단하면 현재 창에서만 다음을 실행한 뒤 가상환경 활성화를 다시 시도할 수 있습니다.

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

현재 설치 검증은 Python 3.13.16, PaddlePaddle 3.2.0 CPU, PaddleOCR 3.7.0, PaddleX 3.7.2 조합입니다. PaddleOCR 모델은 최초 OCR 요청 때 자동으로 `C:\Users\<사용자>\.paddlex\official_models\`에 다운로드될 수 있어 인터넷 연결이 필요합니다. 이후 실행은 캐시 파일을 재사용합니다. 완전 오프라인 실행은 별도로 확인해야 합니다. 모델 파일은 GitHub에 올리지 않습니다.

## 실행

```powershell
.\.venv\Scripts\Activate.ps1
python -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

브라우저에서 <http://127.0.0.1:8765> 을 엽니다. 종료하려면 PowerShell에서 `Ctrl+C`를 누릅니다. 브라우저를 새로고침하면 현재 작업이 초기화됩니다.

## 사용

1. JPEG/PNG/WEBP 영수증 한 장을 업로드하고 **선택한 사진 OCR 처리**를 누릅니다. 여러 장도 순서대로 처리됩니다.
2. OCR에서 추출한 상호·일자·품목 후보·합계를 원본과 대조해 수정합니다. 쉼표나 원화 표기가 없는 숫자는 품목 금액으로 자동 추정하지 않으므로 직접 확인해 입력합니다. 각 품목 금액이 행 합계인지와 영수증 합계 원본을 확인 체크한 뒤 계산 결과를 살펴봅니다. 인식 점수는 정답 확률이 아닙니다.
3. 할인·반품·세금 표기나 연결이 모호하면 앱의 확인 안내에 따라 사람이 판단합니다. 앱은 금액을 자동 보정하지 않습니다.
4. 직접 확인을 마친 뒤 **검토 완료 표시**를 누릅니다. 값 수정 시 완료 상태가 해제됩니다.
5. 필요하면 본인의 Gemini 키를 화면에 입력하고 데이터 전송 고지를 읽은 다음 체크박스와 **Gemini로 대조·검증** 버튼을 사용합니다. 키를 채팅에 보내거나 `.env`에 저장하지 마세요. 무료 Gemini 사용 시 민감·개인정보가 포함된 영수증을 전송하지 않는 것을 권장합니다.
6. 검토 완료된 건만 월별/비용 구분 집계와 CSV/Word 다운로드에 포함됩니다.

## Gemini 키 보호

키는 화면 메모리에만 유지하고 요청 시 FastAPI 서버를 거쳐 Google에 전달합니다. 서버 로그·브라우저 저장소·파일에는 기록하지 않도록 구현했습니다. 공개 인터넷에 서버를 노출하지 마세요. 사용 후 **키 지우기**를 누르거나 탭을 닫으세요. API 연결·무료 사용량은 Google 계정과 시점별 정책에 따라 달라집니다.

## 점검 및 테스트

```powershell
.\.venv\Scripts\Activate.ps1
python -m pytest
```

첫 OCR 호출에서 모델 다운로드가 일어나므로 처음에는 평소보다 오래 걸릴 수 있습니다. CPU 성능과 영수증 품질에 따라 처리 시간과 인식 결과가 달라집니다. OCR 결과와 Gemini 제안은 사람이 확인해야 합니다.

## GitHub에 올릴 때

소스 코드, 문서, 테스트, `requirements.txt`를 올리고, `.gitignore`가 지정한 `.venv/`, `data/`, `.paddlex/`, `models/`, 로그, 키, 업로드/보고서 파일은 제외하세요. 영수증 사진을 공유하려면 먼저 개인정보를 익명화하고 권한을 확인해야 합니다.
