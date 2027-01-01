# 外包小幫手
把範圍清楚的小需求外包出去，用使用者自己的 Claude API 額度，不吃訂閱用量。
- 架構：`helper.py` 是本機小網站（只開給這台電腦），底下叫 `claude` 背景模式做事；畫面在 `web/`，第一次使用的導覽在 `web/tour.js`。細節看 `helper.py` 開頭。
- 派工：需求寫成檔案，執行 `python -X utf8 helper.py --project 專案名稱 --task-file 需求.md --cap 2`；接續加 `--resume 編號`。會花錢，使用者說要外包才派。視窗開著時，派出去的工作也會出現在清單裡。
- 個人設定在 `config.json`（不進 Git）；出廠預設在 `config.example.json`。新增設定欄位時兩邊都要顧到：別人的舊 `config.json` 不會有新欄位。
- 鎖定的專案（`locked`）只讀專案、只寫 `成果/` 和 `記憶/`；回來的東西要自己看過、測過才放進正式檔。
- 金鑰只在 `.env`，由使用者自己在視窗貼；AI 不開、不印。
- 額度是估算：使用者填的 Console 餘額，減掉之後在這裡花的。不要加自動迴圈。
- 刪除工作：分支還要用到的對話會先藏起來（`deleted`），等分支也刪了才真的清掉；成果檔預設留著。
- 改完跑 `python -X utf8 tests/test_all.py`（假 API，不花錢，約 50 秒）；畫面要另外開瀏覽器操作過。
- 工作列圖示：`taskbar.py` 把 Edge 視窗標成和捷徑同一個身分（`Local.OutsourceHelper`）；開始功能表要有同一個身分的捷徑，釘選時才不會變成 Edge 的圖示。
- 這個 repo 是公開的：專案名稱、本機路徑、金鑰、工作內容都不能進 Git。
