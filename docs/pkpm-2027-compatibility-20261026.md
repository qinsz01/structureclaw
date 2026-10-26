# PKPM 2027 elastic adapter compatibility / PKPM 2027 弹性接口兼容

The 2026-10-26 repair targets the calibrated PKPM 2027R1.0.1 installation on
101.6.51.246. It retains the existing 2025R2.5 profile. SDK imports, worker-local
DLL search paths, material libraries, solver paths and reported versions now
resolve the installed release. Unknown binaries and mixed-release material/solver
pairs still fail. No installed vendor file or shared directory selector is changed.

本次修复兼容 246 上已经独立校准的 2027R1.0.1，保留 2025R2.5 配置。
SDK、进程内 DLL 路径、材料库、求解器路径和结果版本按实际安装识别；未知二进制及跨版本
材料库/求解器组合仍拒绝执行，不修改厂商安装或共享工程目录设置。

| Release / 版本 | Material DLL SHA-256 / 材料库指纹 | Solver SHA-256 / 求解器指纹 |
| --- | --- | --- |
| 2025R2.5 | `ca7a47b9006eb4b4f5f88c37014b0da5c090029de518a1d6ab69dbea0d2f6560` | `28adde523fe58491f96727da7250c21e6304e56aef3d0ba0330da9c57e3adaf3` |
| 2027R1.0.1 | `0045850ca7dfa7f2f3a71fd6b6f807d1be432974f30e388a520185dbf60a00f9` | `333b010d067f820c453972833e18bc9db2328059cbba83e456effd0dc79d9a4d` |

The 2027 project starts without a standard floor. Conversion creates and saves
each independent floor, while preserving the 2025 default-floor behavior.
Descriptive elastic material names need no inferred nominal design grade when
their explicit E/nu are written and read back through the audited custom-material
API. Recognized grades remain unchanged; explicit unsupported grades still fail.
Pure mechanical `general` sections use the same checked A/Iy/Iz/J compiler as
`custom`, including the existing shear-area and conflicting-geometry guards.

2027 新工程没有默认标准层，转换器逐层创建并保存，兼容 2025 已有首层的行为。
显式 E/nu 通过已校准材料接口写入并核对后，描述性材料名称不再被当作必填牌号；
已识别牌号保持原设置，明确填写的不支持牌号仍拒绝。纯数值 `general` 截面与 `custom`
使用相同的 A/Iy/Iz/J 编译和求解回读检查，保留剪切面积及几何冲突限制。

Scope remains first-order elastic analysis with the previously calibrated native
representations. The version-bound 2025 code-design/rigid-end profiles are not
qualified for 2027 by this repair. The historical scenario freeze is unchanged;
this is engineering integration work, not a candidate-agent experiment or a new
freeze. Frozen benchmark answers and numerical tolerances are unchanged.

范围为既有校准表示的一阶弹性分析，不据此扩展 2027 规范设计或刚域配置。
历史冻结保持原样；这是工程集成验证，不是候选模型实验，也没有生成新冻结。
题库标答和数值容差均不改动。

Validation / 验证:

```bash
PYTHONPATH=backend/src/agent-skills/analysis/runtime:backend/src/skill-shared/python \
  python -m pytest backend/src/agent-skills/analysis/pkpm-static/__tests__ \
  backend/src/agent-skills/analysis/runtime/__tests__/test_native_model_contract.py \
  backend/src/agent-skills/analysis/runtime/__tests__/test_commercial_context.py -q
node tests/runner.mjs validate validate-analyze-contract
```

257 tests and 7 subtests passed; the analyze contract passed. Real native STD-080
capture passed both StructureClaw and Codex evaluator entry points. Complete
16-case/19-state native receipts, strict numerical diagnostics and the local patch
are retained in the benchmark repository under
`docs/implementation/reviews/pkpm-2027-compatibility-20261026/`.
Native solver completion alone does not establish a benchmark pass: small native
result differences exceeding a frozen strict tolerance remain failures.

257 项测试及 7 项子测试、分析接口契约检查通过。STD-080 真实求解采集通过两个评估入口。
完整 16 案例/19 状态回执、严格数值诊断及本地补丁见 Bench 上述目录。
原生求解完成不代表题库通过；超过冻结严格容差的微小差异仍记录为失败。
