# Hướng dẫn & Lưu ý khi thêm Entity mới vào Compact Field

Tài liệu này tổng hợp các điểm cần kiểm tra và cập nhật khi bổ sung một entity mới vào **Compact Field** (ví dụ: mẫu xe tăng mới, tổ lái **Crew**, bộ binh **Soldiers**, phương tiện cơ giới, v.v.).

---

## 1. Cấu trúc thư mục liên quan

- **Assets 3D & Âm thanh:** `public/assets/compact-field/`
  - Model `.glb`: `public/assets/compact-field/*.glb`
  - Âm thanh (SFX): `public/assets/compact-field/sfx/*.wav`
- **Mã nguồn game:** `src/components/Apps/compact-field/`
  - `tankActor.ts` — Khai báo spec (`TANK_SPECS`), load rig/animation và điều khiển vật lý xe tăng.
  - `sound.ts` — Quản lý `AudioContext`, nạp `.wav`, mix âm lượng app, loop và suy giảm theo khoảng cách.
  - `rangeShots.ts` — Đạn đạo, kiểm tra va chạm trúng entity / địa hình / vật cản, phát nổ.
  - `tankWrecks.ts` — Sinh xác cháy khi xe bị tiêu diệt.
  - `aiController.ts` — AI điều hướng, chiếm cứ điểm và nhắm bắn.
  - `domination.ts` — Logic 4 cứ điểm (A/B/C/D) và điểm ticket.
  - `worldMap.ts` — Bản đồ, `SPAWN_POINTS`, collider vật cản.
  - `compactFieldEngine.ts` — Vòng lặp game chính, camera, input, kết nối UI/HUD và âm thanh.
  - `CompactFieldApp.tsx` / `TacticalMinimap.tsx` / `DeltaForceReticle.tsx` — Giao diện chọn phe, HUD, minimap.

---

## 2. Âm thanh (Sound Effects - SFX) — Những lỗi hay gặp & Cách thêm chuẩn

### 2.1. Nguồn âm thanh & Định dạng file
- Bộ SFX chuẩn đang dùng lấy từ repo chính thức của War Thunder:
  `GaijinEntertainment/fmod_studio_warthunder_for_modders` (thư mục `Assets/tanks/...`, `Assets/weapons/...`, `Assets/infantry/...`, `Assets/dialogs_wt_tanks_2023/...`).
- **Lưu ý định dạng:** Các file `.wav` trong repo War Thunder thực chất được nén **Ogg Vorbis** (`OggS`). Web Audio (`decodeAudioData`) trên Chrome/Edge/Firefox đọc trực tiếp được; nếu cần tương thích thêm Safari/iOS thì convert sang PCM `.wav` hoặc `.mp3`/`.aac` bằng `ffmpeg`.
- Đặt toàn bộ file mới vào `public/assets/compact-field/sfx/` (tên không dấu, viết thường, gạch dưới).

### 2.2. Nơi khai báo & Cách tổ chức trong `sound.ts`
1. **Khai báo đường dẫn trong `files` (`createTankSound`):**
   - Với âm thanh **chỉ của người chơi** (ví dụ động cơ, khởi động/tắt máy, súng máy đồng trục của xe đang lái): có thể nạp theo `tankId` / `entityId`.
   - Với âm thanh mà **AI / entity khác cũng phát ra** (ví dụ tiếng pháo `shotT34` / `shotTiger1`, tiếng súng bộ binh, tiếng nổ): **bắt buộc phải nạp sẵn buffer cho mọi loại entity xuất hiện trong trận**, không chỉ nạp mỗi loại của player.
2. **Tuyệt đối tránh dùng "sound tự chế / dùng ké":**
   - Không tái sử dụng nhầm âm thanh khác bản chất (ví dụ lấy `reload_close.wav` làm tiếng súng máy hoặc tiếng trúng đạn, hay lấy tiếng bắn pháo làm tiếng nổ xe).
   - Mỗi nhóm hành động cần asset riêng:
     - **Tank mới:** động cơ (`_engine`, `_engine_start`, `_engine_stop`), pháo chính (`_shot`), súng máy (`coax_<id>_loop` + `coax_<id>_tail`), xoay tháp pháo (`turret_turn`), nạp đạn (`reload_insert` + `reload_close`), trúng giáp (`hit_ap` / `hit_mg`), nổ xe (`tank_destroyed` + `ammo_explode`), nổ đất (`ground_explosion`).
     - **Soldiers (Bộ binh):** tiếng bước chân (chạy/đi bộ), tiếng súng cá nhân (nên tách `loop` + `tail` nếu bắn liên thanh, hoặc biến thể `one-shot` cho súng trường), tiếng trúng đạn (thịt/giáp nhẹ khác với tiếng thép xe tăng), tiếng gục ngã.
     - **Crew (Tổ lái / Chỉ huy):** voice callout (nạp đạn xong, bắn trúng, hạ địch, hỏng động cơ). Cần đặt **cooldown** (ví dụ 1.5–3s) và ưu tiên mức độ quan trọng để tránh các câu thoại đè lên nhau.

### 2.3. Các quy tắc kỹ thuật bắt buộc khi thêm SFX
- **Đi qua master `output` GainNode:** Mọi `AudioBufferSourceNode` phải nối vào `output` (đã subscribe `getDesktopAppVolume(state, 'compact-field')`), tuyệt đối không nối thẳng tới `ctx.destination` để tránh làm hỏng thanh âm lượng của Windows/App.
- **Suy giảm theo khoảng cách (Distance Attenuation):** Mọi âm thanh phát sinh từ AI hoặc điểm nổ trên bản đồ cần tính khoảng cách tới camera (`pos.distanceTo(camera.position)`) và nhân hệ số qua `distanceAtten(distance, maxRange)`. Nếu gain sau suy giảm `<= 0.015` thì bỏ qua, không tạo node mới.
- **Chống spam & âm thanh bị "máy":**
  - Âm thanh tần suất cao (đạn súng máy trúng giáp, bước chân, va chạm liên tục) phải có debounce/throttle theo `performance.now()`.
  - Dùng `playVariant([...])` kết hợp `rateJitter` nhẹ (`±3%–6%`) để các phát bắn/va chạm liên tiếp nghe tự nhiên.
- **Dọn dẹp vòng lặp (Loop cleanup):** Mọi âm thanh `loop = true` (động cơ, xoay tháp pháo, súng máy liên thanh, bước chân chạy) bắt buộc phải tắt/fade-out trong **tất cả** các trạng thái sau:
  - Entity chết (`!alive`), hoặc hết trận (`winner`).
  - Game tạm dừng (`stop()` trong `compactFieldEngine.ts`) hoặc mất focus/ẩn tab.
  - Đổi vũ khí (`setWeapon`), nhả nút bắn (`setFireHeld(false)`), hoặc quá nhiệt (`coaxOverheated`).
  - Khi unmount / thoát game (`dispose()`).

---

## 3. Model 3D, Rigging & Animation

### 3.1. Thêm một Tank mới (`TankActor`)
`TankActor` (`tankActor.ts`) kiểm tra nghiêm ngặt cấu trúc của file `.glb` trong constructor và sẽ ném lỗi `Invalid rig for tank ...` nếu thiếu bất kỳ thành phần nào sau đây:
- Node tên `Tank` có `userData.track_reference_speed_mps` (`number > 0`).
- Node tên `Turret_Yaw` (con của `Tank`, xoay quanh trục `Y`).
- Node tên `Barrel_Pitch` (con của `Turret_Yaw`, xoay quanh trục `Z`), có `userData.pitch_min_degrees` và `userData.pitch_max_degrees`.
- 2 animation clip trong `.glb`: `Tracks_Left` và `Tracks_Right`.
- **Hướng trục mặc định:** Mặt trước xe và nòng pháo hướng về trục `-X` cục bộ (vì `getMuzzleWorld()` và `getTurretWorldYaw()` dùng vector `(-1, 0, 0)`).
- **Xác xe cháy (`tankWrecks.ts`):** `createTankWrecks` clone `template.scene` và cũng đọc `Turret_Yaw` / `Barrel_Pitch` để giữ nguyên góc tháp pháo khi xe nổ. Khi thêm `TankId` mới, phải cập nhật cả `setTemplates(...)` trong `tankWrecks.ts` lẫn phần load `.glb` ở `initMatch()` trong `compactFieldEngine.ts`.

### 3.2. Thêm Crew hoặc Soldiers (Non-tank Entities)
- **Không ép dùng `TankActor`:** Crew/Soldiers không có xích, tháp pháo hay nòng pháo theo chuẩn `TankActor`. Hãy tách class riêng (ví dụ `SoldierActor` / `CrewActor`) quản lý `THREE.AnimationMixer` với các clip như `Idle`, `Run`, `Aim`, `Fire`, `Death` (hoặc gắn vào bone/socket trên `tank.turret` / `tank.root` nếu là Crew ngồi ngoài xe).
- **Tỷ lệ thế giới (`WORLD_SCALE = 3`):** Lưu ý quy đổi tốc độ và kích thước đồng bộ với xe tăng:
  - Tốc độ thực tế (m/s) cần chia `WORLD_SCALE` (3).
  - Khoảng cách mét hiển thị trên reticle được tính bằng `distance * 3`.
- **Giải phóng bộ nhớ GPU:** Trong `dispose()` của `compactFieldEngine.ts`, đảm bảo gọi `mixer.stopAllAction()` và `disposeSceneResources(...)` cho mọi template/mesh mới nạp.

---

## 4. Gameplay, Va chạm, AI & UI

1. **Đăng ký cấu hình & Spawn:**
   - Thêm ID vào `TankId` (`tankActor.ts`) và `SoundTankId` (`sound.ts`), hoặc tạo type/spec riêng cho bộ binh/crew.
   - Kiểm tra `SPAWN_POINTS` trong `worldMap.ts` (hiện mặc định có 4 điểm mỗi phe `soviet` / `germany`). Nếu tăng số lượng entity hoặc thêm đội lính đi kèm, cần thêm tọa độ spawn tránh đè lên xe tăng hoặc vật cản.
2. **Va chạm & Hitbox (`rangeShots.ts`):**
   - Hiện `shots.update()` kiểm tra trúng đạn dựa trên hình cầu tâm `(tank.pose.x, terrainY + 0.48, tank.pose.z)` với bán kính `tank.spec.hitRadius`.
   - Với **Soldiers**, bán kính ngang nhỏ hơn nhiều nhưng chiều cao thân người khác với xe tăng; nên tách hàm kiểm tra hitbox riêng (capsule/cylinder hoặc sphere thấp/cao phù hợp) và xử lý sát thương riêng (ví dụ đạn súng máy `isTracer` gây sát thương lớn lên lính nhưng không/ít xuyên giáp xe tăng).
   - Với **Crew** (nếu cho phép bắn hạ tổ lái lộ thiên): cần phân biệt trúng giáp xe vs trúng thành viên tổ lái để không trừ nhầm HP thân xe hoặc kích hoạt `wrecks.spawn()`.
3. **AI & Chiếm cứ điểm (`aiController.ts`, `domination.ts`):**
   - `computeAiCommand` hiện viết riêng cho động học 2 băng xích (`throttle`, `steer`, `yawChange`, `nextPitch`) và có state theo `bot.id` trong `botBrains` / `tankKinematics`.
   - Bộ binh cần bộ AI riêng (di chuyển tìm vật cản/che chắn, không bị kẹt quay đầu kiểu xe tăng) và phải được reset sạch khi gọi `resetAiState()` trong `resetMatch()`.
   - Kiểm tra `domination.update(...)`: quyết định rõ entity mới có được tính vào danh sách unit chiếm cứ điểm A/B/C/D hay không.
4. **HUD, Minimap & Màn hình chọn phe (`CompactFieldApp.tsx`, `TacticalMinimap.tsx`):**
   - Nếu là xe/entity cho người chơi điều khiển: cập nhật `FACTION_CARDS` (hoặc selector chọn đơn vị) trong `CompactFieldApp.tsx` và các thông số HUD (`reload`, `speed`, `hp`, vũ khí).
   - Nếu entity cần hiện trên minimap, killfeed hoặc bảng điểm: đưa vào mảng `units` (`MinimapUnit`), `killfeed` và `scoreboard` trong `emitHud()` (`compactFieldEngine.ts`), đồng thời thêm icon/màu phân biệt trên `TacticalMinimap.tsx` (ví dụ chấm nhỏ cho lính, biểu tượng xe cho tank).

---

## 5. Checklist kiểm tra nhanh trước khi hoàn thành

- [ ] Asset `.glb` và `.wav` nằm đúng trong `public/assets/compact-field/` và load bằng `${import.meta.env.BASE_URL}...` (không hardcode `/`).
- [ ] Không còn âm thanh placeholder / dùng ké giữa các hành động khác nhau.
- [ ] Đã test đủ: âm thanh của player, âm thanh của AI ở xa/gần, trạng thái chết/respawn, tạm dừng (`Esc`), đổi vũ khí, và tắt/bật app (`dispose()`).
- [ ] Đã kiểm tra `npx tsc --noEmit` và `npx vite build` không phát sinh lỗi mới.
