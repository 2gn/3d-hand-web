# 3D Hand Web

Webカメラによるリアルタイムの手のトラッキングと 3D 物理演算を組み合わせた、ブラウザ上のインタラクティブ 3D サンドボックスです。**Vite**、**Three.js**、**MediaPipe Tasks Vision**、**Rapier 3D** を使用して構築されています。

Webカメラに手を映してピンチ（つまみ）やグリップ動作を行うことで、重さや質感の異なる 3 種類の 3D キューブをつかんで持ち上げたり、投げたりして遊ぶことができます。

## 主な機能と構成

1. **Web Worker による非同期ハンドトラッキング** (`handDetector.js`, `detector.worker.js`)
   - Webカメラの映像フレームを `ImageBitmap` として専用のバックグラウンド Web Worker に送信し、`@mediapipe/tasks-vision` の `HandLandmarker`（GPU デリゲート、失敗時は CPU へフォールバック）で推論を実行します。
   - ML 推論をメインスレッドから分離することで、Three.js の描画ループをブロックせず滑らかなレンダリングを維持します。

2. **3D 手のひら位置・向き・グリップ推定** (`palmGeometry.js`)
   - MediaPipe の 2D 正規化ランドマークと 3D `worldLandmarks` を組み合わせ、カメラからの距離（メートル単位）、高さ、手のひらの向き（法線）、親指と人差し指によるグリップ／ピンチ状態を指数平滑化付きで算出します。

3. **フレーム間補間・デッドレコニング** (`handExtrapolator.js`)
   - カメラ推論（約 30 FPS）と Three.js の高フレームレート描画の間を、`HandExtrapolator` による速度推定と指数減衰付きのデッドレコニングで滑らかに補間します。

4. **3D シーンと物理インタラクション** (`app.js`, `interactiveCube.js`)
   - Three.js で OrbitControls・影付きライティング・床グリッドを構築し、`@dimforge/rapier3d-compat`（WebAssembly 版 Rapier 3D）で床と周囲の壁を含む物理ワールドをシミュレーションしています。
   - トラッキングされた手（最大 2 本）は、親指と人差し指の距離に応じて半径や太さが変化する 3D リングとして表示されます。
   - 物理パラメータとテクスチャが異なる 3 つの `InteractiveCube` を配置しています：
     - **Light Cube**（スポンジ質感）：軽量・高反発・重力スケール小さめ、持ち上げ時の Y 軸倍率 `1.2x`
     - **Normal Cube**（木材質感）：標準的な物理特性、持ち上げ時の Y 軸倍率 `1.0x`
     - **Heavy Cube**（金属質感）：高密度・低反発・重力スケール大きめ、持ち上げ時の Y 軸倍率 `0.8x`

5. **UI・キャリブレーション・プリセット管理** (`index.html`, `main.js`, `presetManager.js`)
   - 描画 FPS / 推論 FPS、グリップ状態、キューブの掴み状態、Webカメラプレビュー、キューブ位置のリセットボタン（`R` キー対応）を表示します。
   - X / Y / Z 軸の移動倍率、位置オフセット、掴み維持の猶予フレーム数（Stickiness）、Z 軸反転（Flip Z）を調整でき、組み込みプリセットや `localStorage` へのカスタムプリセット保存に対応しています。

## 技術スタック

- **描画**: [Three.js](https://threejs.org/) (`three`)
- **物理演算**: [Rapier 3D](https://rapier.rs/) (`@dimforge/rapier3d-compat`)
- **ハンドトラッキング**: [MediaPipe Tasks Vision](https://developers.google.com/mediapipe/solutions/vision/hand_landmarker) (`@mediapipe/tasks-vision`)
- **ビルドツール**: [Vite](https://vitejs.dev/) (`vite`)

## 使い方

```bash
# 依存パッケージのインストール
npm install

# 開発サーバーの起動
npm run dev

# 本番用ビルド (dist/ に出力)
npm run build

# ビルド結果のプレビュー
npm run preview
```

## 実験モード（Experiment Mode）

URL パラメータ `?mode=experiment` または画面上部の `Experiment Mode` ボタンから、擬似触覚における C/D 比（$\lambda$）検証実験モードに切り替えられます。

- **C/D 比の異方性スケーリング**: 把持中は Y 軸に $\lambda$、X/Z 軸に $1 + (\lambda - 1) \times 0.65$ を適用し、解放時は約 0.28 秒かけてオフセットを線形補間でリセットします。
- **実験プロトコル**: セットアップ（被験者 ID・カウンターバランス設定）→ Step 1（自由探索：白黒キューブ）→ Step 2（24 試行 2AFC 重さ弁別タスク、矢印キー `←` / `→` で回答、CSV 自動出力）→ Step 3（種明かし後の再検証）に対応しています。
- **デバッグ UI 切替**: 実験モード中は `H` キーでデバッグ／キャリブレーション UI の表示を切り替えられます。

