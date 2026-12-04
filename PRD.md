# 영수증 지출 증빙 정리 웹앱 — PRD

- 문서 상태: 구현 전 요구사항
- 확인 기준일: 2026-12-04
- 대상 사용자: Windows 11, VS Code, Python을 쓰는 초보자

## 1. 제품 목표

영수증 사진을 로컬 PaddleOCR로 먼저 읽고, 읽은 원문과 금액 검사 결과를 사람이 검토·수정할 수 있게 한다. 사용자가 별도로 외부 전송에 동의하고 Gemini 검증을 요청했을 때만 원본 사진과 OCR 데이터를 Gemini에 보내 대조한다. 최종 지출 내역은 사용자가 확인 완료한 건만 집계·내보낸다.

초기 버전은 한 대의 Windows PC에서 쓰는 로컬 웹앱이다. HTML/CSS/JavaScript 화면과 Python FastAPI 서버를 사용한다. 새로고침 시 작업을 초기화하고 영수증 이미지는 영구 저장하지 않는 것을 기본으로 한다.

## 2. 범위와 원칙

### 포함

- 영수증 여러 장 선택, 드래그 앤 드롭, 휴대폰 카메라 촬영
- 이미지 방향 보정과 확대·회전 미리보기; 원본 바이트는 별도로 보존
- PaddleOCR 사전 학습 모델의 CPU 추론
- OCR 원문·텍스트 위치·인식 점수와 구조화 필드 보존
- 합계 산술 검사, 확인 필요 표시, 중복 의심 알림
- 사용자가 요청하는 경우에만 Gemini 이미지 대조와 JSON Schema 제안
- 직접 수정, 제안별 수락, 검토 완료 표시
- 검토 완료 건에 한한 월별·비용 구분별 집계, CSV와 Word(.docx) 출력
- 순차 처리, 진행 상태, 건별 오류와 재시도

### 하지 않음

- 모델 학습·파인튜닝, OCR 자동 대체, Gemini 제안의 자동 반영
- OCR 점수를 정답 확률로 해석
- 영수증에 없는 세금·업무 목적·항목을 추정해 채움
- 회계·세무 자문 또는 증빙의 진위 보증
- 첫 버전의 로그인, 공유 DB, 장기 이미지 보관, 다중 사용자 배포

## 3. 사용자 처리 흐름

1. 사용자가 파일을 고르거나 카메라로 촬영한다. 카메라는 촬영과 닫기 모두에서 `MediaStreamTrack.stop()`으로 장치를 해제한다.
2. 파일을 순서대로 서버에 보내 OCR을 실행한다. 처리 건수와 현재 파일, 성공·실패를 보여 주고 실패한 파일은 OCR을 다시 실행할 수 있다.
3. 회전·방향 보정된 사본으로 OCR하되 원본 이미지와 원본 표시를 보존한다.
4. OCR 원문을 텍스트, 다각형/위치, 점수로 남기고, 상호·거래일·품목·수량·단가(읽힌 경우)·금액·합계·할인/반품/세금 표시를 구조화한다.
5. 항목과 합계를 대조한다. 명시된 금액으로만 계산하며, 금액 역할이나 포함 관계가 모호하면 “확인 필요”로 둔다. 임의로 값을 맞추지 않는다.
6. (선택) 사용자가 Gemini 키를 입력하고 외부 전송 동의를 확인한 다음 “Gemini로 대조·검증”을 누른 경우에만 원본, OCR 원문, 구조화 결과, 검사 결과를 보낸다.
7. OCR 원래 값과 Gemini 제안을 나란히 표시한다. 제안에는 필드, 수정 이유, 원본에서 다시 볼 위치/근거, 불확실할 때의 확인 필요 상태가 포함된다. 선택한 제안만 반영한다. Gemini 실패 시 OCR 결과를 유지하고 재시도할 수 있다.
8. 사람이 직접 수정하고 검토 완료 표시를 한다. OCR/Gemini/금액 오류나 필드 수정이 생기면 완료 상태를 해제한다.
9. 검토 완료 건만 집계하고 CSV 또는 Word 정산 보고서를 만든다. 새로고침 전 필요한 파일을 내려받도록 안내한다.

## 4. 화면과 상태

- 모바일 폭에서도 쓸 수 있는 업무용 단일 페이지. 사진 목록, 현재 이미지, OCR 추출값/원문, 금액 검사, Gemini 제안, 검토 상태를 구분한다.
- 원본 보기 확대와 90도 회전은 검토용 표시 상태에 적용한다. 회전된 미리보기와 OCR용 보정본을 원본과 혼동하지 않는다.
- 사용자 API 키는 입력·표시/숨김·삭제가 가능하다. 메모리에서만 유지하고 브라우저 저장소, URL, 파일, DB, 로그, 내보내기 결과에 기록하지 않는다. 요청 실패/탭 초기화 시 다시 입력해야 할 수 있음을 알린다.
- 외부 전송 동의는 명시적 체크박스로 받고 기본값은 해제한다. 동의가 없으면 Gemini 요청을 막는다. 무료 티어의 입력 데이터 사용 정책과 개인·민감 정보 업로드 위험을 안내한다.
- OCR/Gemini 결과는 제안과 원본 값으로 분리한다. Gemini 응답은 스키마 검증 후에만 제안으로 표시한다.
- 영수증별 처리 상태 예: 대기, OCR 처리 중, 검토 필요, Gemini 확인 중, 검토 완료, 실패. 자동 완료 처리는 없다.
- 동일 상호·날짜·금액 등 중복 의심은 참고 경고만 제공한다. 자동 삭제·병합하지 않는다.

## 5. OCR 및 설치 기준

### 선택 모델과 호환성 확인

2026-12-04 PaddleOCR 공식 문서는 PaddleOCR 3.7.x ↔ PaddleX 3.7.x, PaddlePaddle >=3.0.0을 대응 버전으로 안내한다. PaddleOCR 일반 설치 문서는 Python 3.9 이상을 요구한다. 이 Windows 환경에서는 Python **3.13.16 64-bit**, `paddlepaddle==3.2.0`의 CPython 3.13 Windows CPU wheel, `paddleocr==3.7.0`, `paddlex==3.7.2` 설치를 실제 확인했다. 따라서 현재 재현 명령은 Python 3.13 기준으로 한다. Python 3.11은 이 환경에 설치되어 있지 않아 이 앱에서 검증하지 않았다.

한국어/영어/숫자 인식 모델은 공식 모델 목록에 있는 **`korean_PP-OCRv5_mobile_rec`**를 명시적으로 선택한다. 공식 문서상 한국어·영어·숫자를 지원하고 모델 저장 크기 14 MB, 인식 평균 정확도 88.0%로 기재되어 있다. 이 수치는 공식 벤치마크 항목이지 영수증 정확도나 개별 인식의 정답 확률이 아니다. CPU 추론을 사용하고 OCR 엔진은 자동으로 바꾸지 않는다. 검출 모델과 인식 모델 조합은 설치 후 실제 Windows CPU에서 확인하고 잠근다.

### 초보자용 Windows 설치 후보

Python **3.13 64-bit**를 별도 가상환경에 설치한다. 이 프로젝트 환경에서 PaddlePaddle CPU wheel과 PaddleOCR 3.7.0 조합이 실제 설치·CPU 추론된 버전이다. 모델 학습 도구는 설치하지 않는다.

PowerShell에서 프로젝트 폴더를 연 다음:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install paddlepaddle==3.2.0 -i https://www.paddlepaddle.org.cn/packages/stable/cpu/
python -m pip install -r requirements.txt
python -m pip check
python -c "import paddle; print(paddle.__version__); print(paddle.device.get_device())"
```

이 작업에서 CPU wheel 설치, `pip check`, PaddleOCR 3.7.0/PaddleX 3.7.2 실제 추론을 Python 3.13.16에서 확인했다. `requirements.txt`에는 성공한 직접 의존성 버전을 고정했다. Python 3.11의 Windows wheel/조합은 실행 검증하지 않았다. 새 환경 설치 시 공식 CPU index에서 PaddlePaddle을 먼저 설치한 뒤 requirements를 설치한다. 설치가 안 되면 에러와 공식 지원 wheel을 확인하고, 임의로 OCR 라이브러리를 바꾸지 않는다.

### 모델 최초 다운로드와 이후 오프라인 추론

- PaddleOCR 패키지 설치와 사전 학습 추론 모델 파일 다운로드는 별개다. 이 실행에서 최초 추론 시 기본 방향/검출/인식 모델이 `C:\Users\user\.paddlex\official_models\`에 다운로드되었고, 이후 요청은 해당 캐시를 재사용했다.
- 첫 모델 다운로드 시간과 크기를 별도 측정한다. 모델 파일은 GitHub에 올리지 않는다.
- 캐시 파일 재사용을 확인했지만 네트워크를 실제 차단한 완전 오프라인 추론은 아직 확인하지 않았다. 모델을 못 찾거나 손상된 경우는 명시적 오류로 보여 준다.
- EXIF 방향 적용, 필요 시 90도 방향 분류, 크기/색상 정규화 등은 메모리 내 복사본에 적용한다. 원본 파일은 저장하거나 덮어쓰지 않는다.
- OCR 원문마다 인식 문자열, 위치(다각형 좌표), score, 순서 및 해당 이미지 ID를 저장한다. score 라벨은 “OCR 인식 점수”이며 “정답 확률”이라고 표시하지 않는다.
- OCR 연결 정보가 불확실한 구조화 값은 null/확인 필요로 둔다. 금액 파싱 실패를 0원으로 바꾸지 않는다.

## 6. 금액 계산 및 출력

- 계산은 Python 서버에서 수행한다. 금액은 부동소수점 대신 원화 정수 또는 `Decimal`을 사용한다.
- OCR이 찾아낸 품목 금액이 행 합계인지 단가인지 자동으로 단정하지 않는다. 사용자가 품목별 행 금액과 영수증 합계 표기를 각각 확인 표시해야 산술 비교를 수행한다.
- 품목 수량·금액과 명시된 합계로 검산하되 할인, 쿠폰, 반품/취소, 세금/봉사료의 부호·합계 포함 여부를 영수증 표기에서 확인한다.
- 의미가 분명하지 않은 합산 공식은 실행 결과를 “검산 불가/확인 필요”로 표시한다. 반올림·세금 포함 여부를 추정하거나 OCR 값을 자동 수정하지 않는다.
- CSV는 한국어 Excel 호환을 위해 UTF-8 BOM을 검토한다. 셀 첫 글자의 `=`, `+`, `-`, `@` 등 CSV 수식 실행 위험을 안전하게 처리한다.
- CSV와 Word 보고서에는 검토 완료 건만 포함하고 생성 시점/집계 기간/비용 구분을 보여 준다. Gemini 키와 원본 OCR 진단 데이터는 출력하지 않는다.
- 기간과 비용 구분별 집계는 검토 완료된 최종 사람이 확인한 금액만 사용한다.

## 7. Gemini 최종 대조

### API 후보 확인

공식 Google 문서에서 기본 모델 후보 **`gemini-3.5-flash-lite`**를 확인했다. 현재 안정 모델 이름이 문서에 있으며 텍스트·이미지 입력과 구조화 출력(JSON Schema)을 지원한다. 서버 구현은 Google 공식 `google-genai` SDK 1.75.0의 Interactions API를 사용하고 `store=False`로 stateless 요청을 지정한다. 설치한 SDK에서 `interactions.create`와 `store` 인자 존재를 확인했다. 실제 Gemini API 호출은 키를 받거나 보내지 않았으므로 아직 검증하지 않았다. 모델명과 API 규격은 실행 시점에 재확인한다.

공식 가격 문서(확인일 기준)는 해당 모델에 무료 티어를 표시하지만 무료 사용량/제한은 변동될 수 있다. 무료 티어 입력·출력은 Google 제품 개선에 사용될 수 있고, 사람 검토자가 처리할 수 있다는 Gemini API 약관 안내가 있다. 따라서 영수증에 이름·카드 일부·주소 등 개인정보나 민감·기밀 정보가 있으면 무료 티어로 보내지 않도록 경고한다. 동의는 외부 전송 허가이지 데이터 처리 조건을 바꾸는 기능이 아니다. 학생 본인의 계정이 Google의 연령/약관 조건을 충족하는지도 사용자가 확인해야 한다.

### 보낼 내용과 반환 형식

명시적 동의 및 버튼 클릭 이후에 한해 다음을 한 건씩 전송한다.

1. 원본 영수증 이미지(보정 사본이 아니라 사용자가 촬영/업로드한 원본)
2. OCR 전체 텍스트와 위치·점수
3. 구조화된 OCR 필드와 금액 검사 결과

Gemini 지시에는 “이미지와 추출값 비교만 수행, 읽을 수 없는 값/세금/업무 목적 추측 금지, 불일치가 없다고 보장하지 않기, 불확실하면 확인 필요”를 명시한다. JSON Schema는 최소한 `findings[]` 및 `proposals[]`를 포함하며 각 제안은 `field`, `ocr_value`, `suggested_value`(불확실하면 null), `reason`, `image_evidence`(확인할 위치/텍스트 또는 null), `needs_human_review`를 갖는다. 응답은 서버에서 JSON 파싱과 스키마 검증을 한 다음 화면에 원래 OCR 값과 나란히 제시한다. 모델 응답은 원본 데이터를 덮어쓰지 않으며 선택한 제안만 최종값에 반영한다.

API 키는 매 요청 시 사용자가 직접 제공하고 처리 후 폐기한다. URL/query, 브라우저 저장소, 서버 환경 파일, DB, 애플리케이션/프록시 로그, 예외 메시지, CSV, Word, 분석 기록에 남기지 않는다. 서버 로그는 키 헤더와 요청 본문을 마스킹하고, 이미지·본문을 로그에 기록하지 않는다.

### 오류와 보안

- Gemini 미요청/동의 해제 시 외부 호출 0회가 테스트 기준이다.
- 키가 없거나 호출이 실패해도 OCR 결과와 수정 내용은 유지한다. 오류를 표시하고 재시도 버튼을 제공한다.
- 서버와 브라우저 간 업로드 크기/형식 제한, 요청 시간 제한, 업로드 파일 검증, 임시 파일 정리 및 출처 제한을 구현한다.
- 키 입력 화면은 키 노출 방지 주의사항을 안내하고, 삭제 버튼으로 입력값과 화면 상태를 메모리에서 지운다.
- 본 앱은 로컬 단일 사용자용이다. 공개 인터넷에 서버를 열어 키를 받는 운영은 별도 인증·속도 제한·HTTPS·개인정보 검토 없이는 허용하지 않는다.

## 8. 검증 및 완료 기준

완료 기준의 수치는 개발 전 제안 목표이며 결과를 미리 주장하지 않는다. 정확도는 수작업 정답 라벨이 있는 별도 평가 세트에서 보고한다.

1. **환경/OCR:** Windows 11 CPU 환경에서 설치 및 `pip check` 성공. 모델을 최초 다운로드한 경로와 시간 기록. 캐시한 동일 이미지가 네트워크 차단 상태에서도 추론됨. OCR 원문/좌표/score 보존.
2. **정확도:** 깨끗한 이미지와 카메라 촬영본을 분리해 각각 20장 이상(가능하면 다양한 조명·회전·기울기) 평가. 상호·날짜·합계의 exact-match를 필드별 분자/분모와 함께 보고한다. 제안 목표는 깨끗한 이미지 각각 90% 이상, 촬영본 각각 80% 이상이며, 목표 미달도 숨기지 않고 현 상태·실패 유형을 보고한다. 작은 평가 세트 결과는 일반 성능 보장으로 해석하지 않는다.
3. **비교:** PaddleOCR 단독과 Gemini 대조 후 사람이 채택한 결과를 별도 열/표로 평가한다. Gemini가 수정한 비율, 올바른 제안/잘못된 제안, 누락 탐지, 사람 기각을 정답 라벨로 측정한다. Gemini 유무에 따른 field exact-match와 오류 탐지 precision/recall을 분리한다.
4. **시간:** 최초 모델 다운로드, 서버 cold start, 모델 캐시 후 CPU OCR 추론, 전체 요청 시간을 각각 측정한다. Gemini 왕복 시간은 별도 기록한다. 각 값의 테스트 장비 사양과 표본 수를 함께 기록하고 평균 및 p95를 보고한다.
5. **데이터 무결성:** 원본 이미지가 전처리 뒤에도 동일하고, 금액 모호 사례가 자동 보정되지 않으며, 값 수정 시 검토 완료가 해제됨.
6. **Gemini:** 동의 전 호출 0회, 동의 후 원본+OCR+검사 결과 전달, schema 오류/네트워크 실패 시 OCR 유지·재시도, 제안 미선택 시 원본 값 유지, API 키 로그/저장소/다운로드 파일 검색 결과 0건.
7. **카메라:** 실제 지원 브라우저에서 권한 수락/거부, 촬영, 닫기 후 카메라 LED/track 해제 여부를 직접 확인한다. localhost 외 브라우저 사용에는 secure context(HTTPS)가 필요할 수 있음을 안내한다.
8. **출력/집계:** 미검토 건은 CSV/Word/집계에 들어가지 않음. 비용 구분·월별 집계가 테스트 정답과 일치하고 CSV 수식 삽입이 차단됨.
9. **Vercel:** 실제 빌드/배포를 시도하기 전에 패키지·번들 크기, 모델 제공·캐시 전략, 메모리, 시작/요청 시간, Python 버전 휠 호환을 측정한다. 성공을 확인하지 않으면 배포 가능으로 표시하지 않는다.

현재 작업 폴더에는 영수증 이미지 5개가 있지만 라벨링·OCR·정확도 평가를 하지 않았다. 이 파일들은 로컬 평가에만 사용하고, 개인정보가 들어 있을 수 있으므로 GitHub에 포함하지 않는다. 평가 기준 정답은 사람이 원본을 보고 기록한다.

## 9. 배포 방향

먼저 로컬 Windows 앱을 완성하고 검증한다. Vercel 공식 문서는 FastAPI Python runtime을 제공하지만 일반 Python Function의 압축 해제 전 번들 제한은 500 MB이며, Python 함수와 ML 라이브러리는 크기 제한을 쉽게 넘을 수 있는 예로 제시된다. 현재 PaddleOCR/PaddlePaddle 실제 번들 크기, 메모리, 시작 시간은 측정하지 않았다. 따라서 첫 선택은 **Vercel은 정적 화면만 제공하고 OCR FastAPI는 별도 상시/컨테이너 호스트에 둠**이다. 나중에 실제 측정이 기준을 충족하면 Vercel Python runtime/Services로 합치는 방안을 재검토한다. Vercel 배포·실제 카메라·Gemini 외부 호출은 이 문서 작성 시점에 실행해 확인하지 않았다.

## 10. 공식 참고 문서

확인일: 2026-12-04. “latest” 문서와 가격/무료 제한은 변경될 수 있어 구현 시 다시 확인한다.

- [PaddleOCR 설치 및 Python 요구사항](https://www.paddleocr.ai/latest/en/version3.x/installation.html)
- [PaddleOCR와 PaddleX 버전 대응](https://www.paddleocr.ai/latest/en/version3.x/paddleocr_and_paddlex.html)
- [PaddlePaddle CPU 설치 안내](https://www.paddleocr.ai/latest/en/version3.x/paddlepaddle_installation.html)
- [PaddleOCR 일반 OCR 모델과 CPU 벤치마크](https://www.paddleocr.ai/latest/en/version3.x/pipeline_usage/OCR.html)
- [Gemini 3.5 Flash-Lite 모델·입력·가격](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)
- [Gemini 이미지 입력](https://aistudio.google.com/docs/image-understanding)
- [Gemini 구조화 출력(JSON Schema)](https://aistudio.google.com/docs/structured-output)
- [Gemini API 가격/무료 티어](https://aistudio.google.com/docs/pricing)
- [Gemini API 약관 및 무료 서비스 데이터 처리](https://aistudio.google.com/docs/terms)
- [Gemini API 키 안내](https://aistudio.google.com/docs/api-key)
- [Vercel Python runtime 및 함수 번들](https://vercel.com/docs/functions/runtimes/python)
- [Vercel 함수 제한](https://vercel.com/docs/functions/limitations)
- [Vercel FastAPI 배포 안내](https://vercel.com/docs/frameworks/backend/fastapi)
