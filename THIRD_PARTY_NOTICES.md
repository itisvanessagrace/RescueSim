# RescueSim 외부 구성요소 고지

2026-12-06 기준 현재 소스가 참조하는 외부 구성요소입니다. RescueSim 자체의 배포 라이선스는 공동 개발자가 별도로 결정합니다.

| 구성요소 | 실제 사용 버전과 공급 경로 | 라이선스 및 출처 |
| --- | --- | --- |
| Leaflet | 1.9.4 · UNPKG의 JS·CSS | BSD 2-Clause · Volodymyr Agafonkin(2010–2023), CloudMade(2010–2011). [버전 고정 라이선스](https://github.com/Leaflet/Leaflet/blob/v1.9.4/LICENSE) · [UNPKG](https://unpkg.com/) |
| Chart.js | 4.4.8 · jsDelivr의 UMD JavaScript | MIT · Chart.js Contributors. [버전 고정 라이선스](https://github.com/chartjs/Chart.js/blob/v4.4.8/LICENSE.md) · [jsDelivr](https://www.jsdelivr.com/) |
| @kurkle/color | 0.3.2 · Chart.js UMD 파일에 포함 | MIT · Jukka Kurkela(2018–2021). [버전 고정 라이선스](https://github.com/kurkle/color/blob/v0.3.2/LICENSE.md) |
| OpenStreetMap | 온라인 표준 래스터 타일 · 고정 릴리스 대신 현재 지도 서비스 응답 사용 | © OpenStreetMap 기여자 · 지도 데이터는 ODbL 1.0. 타일 요청은 OSMF의 표준 타일 이용정책을 따릅니다. [저작권·라이선스](https://www.openstreetmap.org/copyright) · [타일 이용정책](https://operations.osmfoundation.org/policies/tiles/) |
| DM Mono | Google Fonts CSS API · 400/500 · 파일 버전 미고정 | SIL OFL 1.1 · DM Mono Project Authors(2020). [공식 라이선스](https://github.com/google/fonts/blob/main/ofl/dmmono/OFL.txt) |
| DM Sans | Google Fonts CSS API · 400/500/600/700 · 파일 버전 미고정 | SIL OFL 1.1 · DM Sans Project Authors(2014). [공식 라이선스](https://github.com/google/fonts/blob/main/ofl/dmsans/OFL.txt) |
| Noto Sans KR | Google Fonts CSS API · 400/500/600/700 · 파일 버전 미고정 | SIL OFL 1.1 · Adobe(2014–2021). [공식 라이선스](https://github.com/google/fonts/blob/main/ofl/notosanskr/OFL.txt) |
| 아이콘과 그림 | RescueSim의 로봇·Station·부상자 표시는 소스의 SVG·CSS·Canvas 도형과 텍스트로 생성합니다. 기본 지도 컨트롤은 Leaflet을 사용합니다. | 외부 아이콘 팩 또는 사진 번들에 대한 참조를 소스에서 확인하지 못했습니다. 지도 이미지의 출처는 위 OpenStreetMap 항목입니다. |

Chrome 요청에서 관측한 Google Fonts 배포 경로 리비전은 DM Mono `v16`, DM Sans `v17`, Noto Sans KR `v40`입니다. 이는 브라우저에 제공된 URL의 리비전이며 프로젝트에서 고정한 글꼴 버전이 아닙니다.

Leaflet JS·CSS 및 Chart.js UMD는 HTTPS의 고정 버전 URL과 하위 리소스 무결성(SRI)을 사용합니다. CDN은 배포 경로이며 각 라이브러리의 라이선스는 위 원문을 따릅니다. Google Fonts 응답과 지도 타일은 서비스에서 동적으로 제공됩니다. 라이브러리나 글꼴 파일을 저장소에 직접 포함하는 경우에는 해당 버전의 고지문과 라이선스 원문을 함께 검토해야 합니다.

Leaflet 문자열 팝업 API의 HTML 처리에 관한 공개 보안 권고를 검토했습니다. 이 앱에서 사용자에게서 온 팝업·툴팁 값은 텍스트 노드 또는 이스케이프로 처리하고, HTML 형식이 필요한 객체 표식은 검증된 ID와 내부 값으로 구성합니다. [Leaflet 관련 공개 권고](https://github.com/advisories/GHSA-h5cx-hfj5-x8v3)
