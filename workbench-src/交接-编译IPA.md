# 工作台源码交接（给编译 IPA 的 AI）

## 目录
- `workbench-src/`：工作台 v2 源码（Node 后端 server/ + 前端 web/），线上跑在腾讯云 43.142.118.98:8444
- `../workbench-ios/`：iOS 外壳工程（SwiftUI + WKWebView 加载 https://43.142.118.98:8444/roomchat），含 project.yml（XcodeGen）
- `../.github/workflows/workbench-ios.yml`：GitHub Actions 云端 Mac 编译流程

## 任务：编译出未签名 IPA
1. 用 XcodeGen 生成工程：`cd workbench-ios && xcodegen generate`
2. 编译：`xcodebuild -project Workbench.xcodeproj -scheme Workbench -configuration Release -sdk iphoneos CODE_SIGNING_ALLOWED=NO build`
3. 打包：把 Workbench.app 放进 Payload/ 后 zip 成 Workbench.ipa
4. 用户用 SideStore + 免费 Apple ID 签名安装（7 天续签），不要付费证书

## 注意
- GitHub Actions macos 任务此前被取消（疑似账号 Actions 额度/消费上限），先查 Billing
- IPA 未签名即可，不要尝试用企业证书
- 工作台后端不在 IPA 里，App 只是外壳加载线上地址
