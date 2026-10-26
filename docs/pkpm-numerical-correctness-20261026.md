# PKPM numerical correctness repair / PKPM 数值正确性修复

This follows the installation compatibility repair. The initial 19-state native
run completed, but 15 requested values exceeded the original strict tolerances.
The causes were isolated using actual solver inputs and an input-only A/B run;
no tolerance or reference answer was changed.

本次继续修复兼容验证留下的 15 项严格数值差异。通过原生输入逐字段检查和只改变输入编译的
对照运行定位原因，没有放宽评分容差，没有修改标答，也没有修改厂商安装。

## Explicit rectangular properties / 显式矩形截面属性

The SDK recomputed A/I/J from physical dimensions. Its float32 intermediate
arithmetic produced values 1–3 ULP away from casting the authored SI properties
once. All 2906 differing fields in the before-run DATA/SDATA audit have this
form; the member endpoint coordinates agreed. For a 300 × 600 mm beam,
authored J rounded once is `0.003707859432324767 m4`, while SDK recomputation
gave `0.003707860130816698 m4` (3 ULP). Small signed forces are sensitive to
cancellation, so a small stiffness-input difference can exceed a strict relative
tolerance on a small result.

SDK 根据尺寸重算截面属性，其 float32 中间运算与显式 SI 属性直接舍入一次存在 1–3 ULP
差异。修复前 DATA/SDATA 中发现 2906 个此类属性差异，构件端点坐标一致。小内力可能涉及
相消，因此小的刚度输入差异仍会超过小结果的严格容差。

The adapter now preserves physical rectangular dimensions and writes complete
authored A/Iy/Iz/J into the audited native member records before solving. It
checks the native shape and existing properties first, writes only the four
float32 property fields, and verifies exact consumption in compiled input and
post-solve DATA/SDATA. Incomplete properties, unknown layouts, design/rigid
profiles and other physical shapes keep their existing paths and restrictions.
The separate 500 mm numeric-section carrier remains analysis-only.

现在保持物理截面尺寸，求解前在已校准记录中精确写入显式 A/Iy/Iz/J。先核对原生尺寸和原属性，
只改动每构件 16 字节，并核对编译输入及求解后 DATA/SDATA 的实际属性。不完整属性、未知布局、
设计/刚域配置和其他物理形状不进入本次新增路径；纯数值截面的载体限制保持原样。

An input-only repeat made all 12 originally failing STD-089/STD-091 values pass
their unchanged tolerances. It also made one pinned-state closure agree; two
free-support reaction-moment failures remained, independently identifying the
second issue.

仅修正输入精度的对照试验，使 STD-089/STD-091 的原 12 项超差全部通过原容差；另一个铰支座
状态也恢复一致，仍余两项自由方向反力矩残差，独立定位出下一个问题。

## Free support moments / 自由转动方向的支座反力矩

Native member-end equilibrium can contain a small closure residual. For a
verified uncoupled rotational spring with K=0, the support reaction is exactly
K*rotation=0. Publishing the end-force residual as a reaction confused these two
quantities; the independent reference already used the proven free-boundary
reaction.

原生端力平衡可能含微小闭合残差。原生回读证明转动刚度 K=0 且无耦合时，支座反力矩严格为
K×转角=0。此前把端力闭合残差作为支座反力发布，与参考中已按自由边界推导的反力语义不一致。

The geometry reader proves the zero rotational block and absent coupling from
actual constraint files. Reaction recovery still checks every incident member,
sign, support load and native boundary. The existing `1e-5 kN.m` closure
rejection limit remains; excessive residuals fail. Only proven free rotations
publish zero moments, with the raw residual and proof retained in
`reactionObjectSources`. Fixed-support moments, raw cuts and native penalty
displacements are preserved.

只在原生约束文件证明零转动块且无耦合时推导零反力矩。仍检查完整关联构件、符号、支座荷载和
原生边界；原有 `1e-5 kN.m` 残差拒绝限值保持不变，超限仍失败。原始残差及证明保存在
`reactionObjectSources`，固定支座的小弯矩、原始端力和原生罚函数位移均保留。

## Validation / 验证

268 Python tests and 7 subtests passed, including rejection of changed shapes,
conflicting properties, nonzero rotational stiffness, unknown coupling and
excessive residuals. The analyze contract passed. On 101.6.51.246, all 19 model
states across the existing 16 PKPM cases completed real staged execution.
All 1672 requested values and 116 derived quantities passed the original strict
tolerances. The baseline, input-only A/B and final evidence are retained in the
benchmark repository at `docs/implementation/reviews/pkpm-numerical-rootcause-20261026/`.

268 项 Python 测试及 7 项子测试、分析接口契约检查通过。246 上既有 16 案例的 19 状态均完成
真实分阶段求解；1672 项原始数值及 116 项派生量全部通过原严格容差。原始失败、对照试验和最终
证据均保留。本次是一阶弹性工程集成验证，不是语言模型实验；历史冻结和 2027 规范设计限制不变。
