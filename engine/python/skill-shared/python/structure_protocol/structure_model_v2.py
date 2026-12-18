"""
StructureModelV2 — Unified structural analysis JSON schema, versions 2.0 / 2.1.

Extends V1 with project info, structure system, seismic/wind parameters,
story definitions, parametric section shapes, per-element material grades,
wall/slab openings, and expanded analysis control fields required by PKPM,
YJK, and other commercial analysis engines.

Backward-compatible: all V1 payloads validate under V2 after migration via
``migrate_v1_to_v2()``; every new field defaults to ``None`` / empty list.

Unit conventions
----------------
Dimension                    Unit
---------------------------  ----
Global coordinates (x,y,z)   m
Story height / elevation      m
Section dimensions            mm   (SectionShape fields: H, B, tw, tf, …)
Floor loads (dead/live)       kN/m²
Concentrated forces           kN
Distributed loads             kN/m or kN/m²
Moments                       kN·m
Elastic modulus E             MPa
Yield strength fy             MPa
Density rho                   kg/m³
"""

from __future__ import annotations

import math
from copy import deepcopy
from typing import Any, Dict, List, Literal, Optional, Union, get_args

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator
from structure_protocol.design_properties import MaterialDesign, MemberDesign, migrate_design_fields
from structure_protocol.section_properties import SECTION_PROPERTY_UNITS, validate_section_physics


def _resolve_entity_alias(
    record: Dict[str, Any], keys: tuple[str, ...], label: str
) -> Optional[str]:
    values = [str(record[key]) for key in keys if record.get(key) is not None]
    if any(not value for value in values):
        raise ValueError(f"{label} must have a non-empty id")
    unique = set(values)
    if len(unique) > 1:
        raise ValueError(f"{label} contains conflicting aliases")
    return values[0] if values else None


# ---------------------------------------------------------------------------
# Project-level information
# ---------------------------------------------------------------------------

class ProjectInfo(BaseModel):
    """项目基本信息 / Project metadata."""

    name: Optional[str] = Field(default=None, description="项目名称")
    code_standard: Optional[str] = Field(
        default=None,
        description="设计规范版本, e.g. 'GB50011-2010', 'GB50010-2010'",
    )
    design_life: Optional[int] = Field(
        default=None, gt=0, description="设计基准期 (年)"
    )
    importance_class: Optional[str] = Field(
        default=None, description="建筑重要性类别, e.g. '甲', '乙', '丙', '丁'"
    )
    extra: Dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Structure system
# ---------------------------------------------------------------------------

STRUCTURE_TYPES = Literal[
    "frame",
    "frame-shear-wall",
    "shear-wall",
    "frame-tube",
    "tube-in-tube",
    "braced-frame",
    "masonry",
    "other",
]

SEISMIC_GRADES = Literal["special", "first", "second", "third", "fourth", "none"]


class StructureSystem(BaseModel):
    """结构体系描述 / Structure system definition."""

    type: Optional[STRUCTURE_TYPES] = Field(default=None, description="结构类型")
    seismic_grade: Optional[SEISMIC_GRADES] = Field(
        default=None, description="抗震等级（全局默认，可被构件级 seismic_grade 覆盖）"
    )
    direction_x_system: Optional[str] = Field(
        default=None, description="X 向抗侧力体系"
    )
    direction_y_system: Optional[str] = Field(
        default=None, description="Y 向抗侧力体系"
    )
    extra: Dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Site & seismic parameters (Chinese code–oriented)
# ---------------------------------------------------------------------------

class SiteSeismicParams(BaseModel):
    """场地与地震参数 / Site and seismic design parameters."""

    intensity: Optional[float] = Field(
        default=None,
        description="设防烈度, e.g. 7, 7.5, 8",
    )
    design_group: Optional[str] = Field(
        default=None,
        description="设计地震分组, e.g. '第一组', '第二组', '第三组'",
    )
    site_category: Optional[str] = Field(
        default=None,
        description="场地类别, e.g. 'I', 'II', 'III', 'IV'",
    )
    characteristic_period: Optional[float] = Field(
        default=None, ge=0,
        description="特征周期 Tg (s)",
    )
    max_influence_coefficient: Optional[float] = Field(
        default=None, gt=0,
        description="水平地震影响系数最大值 αmax",
    )
    damping_ratio: Optional[float] = Field(
        default=0.05, ge=0, le=1.0,
        description="阻尼比 ζ",
    )
    extra: Dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Wind parameters
# ---------------------------------------------------------------------------

class WindParams(BaseModel):
    """风荷载参数 / Wind load parameters."""

    basic_pressure: Optional[float] = Field(
        default=None, ge=0,
        description="基本风压 w0 (kN/m²)",
    )
    terrain_roughness: Optional[Literal["A", "B", "C", "D"]] = Field(
        default=None,
        description="地面粗糙度类别",
    )
    shape_factor: Optional[float] = Field(
        default=None,
        description="风荷载体型系数 μs",
    )
    height_variation_factor: Optional[float] = Field(
        default=None,
        description="风压高度变化系数 μz",
    )
    extra: Dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Story definitions
# ---------------------------------------------------------------------------

class FloorLoad(BaseModel):
    """楼面荷载 / Floor area loads (kN/m²)."""

    type: Literal["dead", "live", "other"] = "other"
    value: float = Field(..., description="荷载值 (kN/m²)")
    description: Optional[str] = None


class StoryDef(BaseModel):
    """楼层定义 / Story definition."""

    id: str = Field(..., min_length=1)
    height: float = Field(..., gt=0, description="层高 (m)")
    elevation: Optional[float] = Field(
        default=None, description="楼层底部标高 (m)"
    )
    is_basement: bool = Field(default=False, description="是否为地下室层")
    rigid_diaphragm: bool = Field(default=True, description="刚性楼板假定")
    floor_loads: List[FloorLoad] = Field(default_factory=list)
    load_area_m2: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False,
        description='Declared actual loaded floor area (m2), never a bounding rectangle / 实际受荷面积')

    # PKPM standard-floor grouping: stories sharing the same group id are
    # modelled as a single representative floor in PKPM's floor-based system.
    standard_floor_group: Optional[str] = Field(
        default=None,
        description="标准层分组 id，相同 group 的楼层共用同一 PKPM 标准层定义",
    )
    # Convenience fields (override / supplement floor_loads when present)
    dead_load: Optional[float] = Field(
        default=None, ge=0,
        description="恒荷载标准值 (kN/m²)，对应 PKPM SysInfoDetail.DeadLoad",
    )
    live_load: Optional[float] = Field(
        default=None, ge=0,
        description="活荷载标准值 (kN/m²)，对应 PKPM SysInfoDetail.LiveLoad",
    )
    extra: Dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode='before')
    @classmethod
    def migrate_load_area(cls, value):
        if not isinstance(value, dict):
            return value
        value = dict(value)
        extra = dict(value.get('extra') or {})
        for key in ('load_area_m2', 'tributary_area'):
            if key not in extra:
                continue
            area = extra.pop(key)
            if 'load_area_m2' in value and value['load_area_m2'] != area:
                raise ValueError(f"Story '{value.get('id')}' load_area_m2 conflicts with extra.{key}")
            value['load_area_m2'] = area
        if 'extra' in value:
            value['extra'] = extra
        return value


# ---------------------------------------------------------------------------
# Parametric section shape
# ---------------------------------------------------------------------------

SECTION_SHAPE_KINDS = Literal[
    "rectangular",      # 矩形实心（混凝土常用）
    "circular",         # 圆形实心
    "I",                # 工字形 / 标准 I 形钢
    "H",                # H 型钢（宽翼缘）
    "T",                # T 形
    "L",                # 等肢角钢
    "box",              # 箱形（空心矩形）
    "hollow-circular",  # 空心圆（圆管混凝土 CFST 除外）
    "channel",          # 槽钢（C 形）
    "Z",                # Z 形
    "cross",            # 十字形
    "thin-walled-I",    # 薄壁工字形
    "built-up-I",       # 焊接组合 I 形
    "built-up-box",     # 焊接箱形
    "pipe",             # 圆钢管
    "double-angle",     # 双拼角钢
    "unequal-angle",    # 不等肢角钢
    "CFT-circular",     # 圆钢管混凝土
    "CFT-rectangular",  # 方（矩）钢管混凝土
    "SRC",              # 型钢混凝土
    "cold-formed-C",    # 冷弯 C 形截面
    "custom",           # 自定义（用 properties 传完整参数）
]

SECTION_PURPOSE = Literal[
    "beam",       # 梁
    "column",     # 柱
    "wall",       # 剪力墙
    "slab",       # 楼板
    "brace",      # 支撑
    "other",      # 其他
]


def canonical_section_kind(value):
    """Accept case/outer-whitespace aliases only; never guess a different shape."""
    if isinstance(value, str):
        return next((kind for kind in get_args(SECTION_SHAPE_KINDS)
                     if kind.casefold() == value.strip().casefold()), value)
    return value


class SectionShape(BaseModel):
    """参数化截面形状 / Parametric section geometry (all dimensions in mm).

    The 16 fields cover the geometry of all 22 SECTION_SHAPE_KINDS.
    Only the fields relevant to the chosen ``kind`` need to be set.

    Common field → kind mapping
    ---------------------------
    H, B                    rectangular, I, H, T, channel, Z, cross, built-up-I, SRC
    H, B, T                 box, built-up-box, CFT-rectangular
    d                       circular, pipe, CFT-circular, hollow-circular
    d, T                    pipe, CFT-circular, hollow-circular (T = wall thickness)
    a, t                    L (equal leg angle)
    a, a2, t                unequal-angle
    H, B, tw, tf            I, H, T, channel
    H, B, tw, tf, tf2, B2   built-up-I with unequal flanges

    Wall sections (purpose="wall")
    --------------------------------
    Use kind="rectangular" with ``T`` (wall thickness in mm). The other
    parameters are not required. Maps to PKPM WallSection.SetSect().
    """

    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)

    kind: SECTION_SHAPE_KINDS = Field(..., description="截面种类")
    _canonical_kind = field_validator('kind', mode='before')(canonical_section_kind)

    # Overall dimensions
    H: Optional[float] = Field(default=None, gt=0, description="截面总高度 (mm)")
    B: Optional[float] = Field(default=None, gt=0, description="截面总宽度 / 翼缘宽度 (mm)")

    # Web / flanges
    tw: Optional[float] = Field(default=None, gt=0, description="腹板厚度 tw (mm)")
    tf: Optional[float] = Field(default=None, gt=0, description="上翼缘厚度 tf (mm)")
    tf2: Optional[float] = Field(default=None, gt=0, description="下翼缘厚度 tf2 (mm，不等翼缘时使用)")
    B2: Optional[float] = Field(default=None, gt=0, description="下翼缘宽度 B2 (mm，不等翼缘时使用)")

    # Wall thickness / hollow sections
    T: Optional[float] = Field(default=None, gt=0, description="壁厚 T (mm，管/箱/空心截面)")

    # Circular / pipe
    d: Optional[float] = Field(default=None, gt=0, description="外径 d (mm)")
    d2: Optional[float] = Field(default=None, gt=0, description="内径 d2 (mm，空心圆)")

    # Angle sections
    a: Optional[float] = Field(default=None, gt=0, description="角钢肢长 a (mm)")
    a2: Optional[float] = Field(default=None, gt=0, description="不等肢角钢第二肢长 a2 (mm)")
    t: Optional[float] = Field(default=None, gt=0, description="角钢肢厚 t (mm)")

    # Built-up / clear dimensions
    hw: Optional[float] = Field(default=None, gt=0, description="腹板净高 hw (mm，组合截面)")
    r: Optional[float] = Field(default=None, ge=0, description="圆角半径 r (mm)")

    # Generic secondary thickness (cold-formed, SRC encased, etc.)
    t2: Optional[float] = Field(default=None, gt=0, description="辅助厚度 t2 (mm)")


# ---------------------------------------------------------------------------
# Extended core models (backward-compatible with V1)
# ---------------------------------------------------------------------------

class NodeV2(BaseModel):
    """节点 / Node — same as V1."""
    model_config = ConfigDict(extra='forbid')

    id: str = Field(..., min_length=1)
    x: float = Field(..., allow_inf_nan=False)
    y: float = Field(..., allow_inf_nan=False)
    z: float = Field(..., allow_inf_nan=False)
    restraints: Optional[List[StrictBool]] = Field(
        default=None,
        min_length=6,
        max_length=6,
        description="[ux, uy, uz, rx, ry, rz]; true=restrained, false=free",
    )
    story: Optional[str] = Field(default=None, description="所属楼层 id")
    mass: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False,
        description="节点集中平动质量 (tonne)，显式节点质量模式不叠加杆件密度质量 / lumped translational mass in tonnes")


class ElementV2(BaseModel):
    """单元 / Element — extended from V1 with per-element grades and geometry."""
    model_config = ConfigDict(extra='forbid')

    id: str = Field(..., min_length=1)
    type: Literal[
        "beam", "column", "timoshenko-beam", "truss", "shell", "solid",
        "wall", "slab", "link", "brace",
    ] = "beam"
    nodes: List[str] = Field(..., min_length=2)
    material: str = Field(..., min_length=1)
    section: str = Field(..., min_length=1)
    story: Optional[str] = Field(default=None, description="所属楼层 id")
    releases: Optional[Dict[str, Any]] = Field(
        default=None,
        description="端部释放条件 / end releases",
    )

    # Per-element material grade overrides (take precedence over global material)
    concrete_grade: Optional[str] = Field(
        default=None,
        description="混凝土强度等级, e.g. 'C30', 'C35'。对应 PKPM ColumnSection/BeamSection.SetConcrete()",
    )
    steel_grade: Optional[str] = Field(
        default=None,
        description="钢材牌号, e.g. 'Q355', 'Q420'。对应 PKPM SteelColumn/SteelBeam.SetSteel()",
    )
    rebar_grade: Optional[str] = Field(
        default=None,
        description="纵筋强度等级, e.g. 'HRB400', 'HRB500'",
    )
    seismic_grade: Optional[SEISMIC_GRADES] = Field(
        default=None,
        description="构件级抗震等级（覆盖 StructureSystem.seismic_grade）",
    )

    # Geometry overrides
    rotation_angle: Optional[float] = Field(
        default=None,
        allow_inf_nan=False,
        description="截面绕构件轴的旋转角 (度)，对应 PKPM SetAngle()",
    )
    offsets: Optional[Dict[str, float]] = Field(
        default=None,
        description=(
            "端部偏心距 (m)，keys: 'i_x', 'i_y', 'i_z', 'j_x', 'j_y', 'j_z'。"
            "对应 PKPM SetExcentricity()"
        ),
    )

    extra: Dict[str, Any] = Field(default_factory=dict)
    design: Optional[MemberDesign] = None

    @model_validator(mode='before')
    @classmethod
    def migrate_design(cls, value):
        return migrate_design_fields(value, 'member')


class MaterialV2(BaseModel):
    """材料 / Material — extended from V1 with code-grade support."""

    id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    E: float = Field(..., gt=0, description="弹性模量 (MPa)")
    G: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False, description='Explicit shear modulus (MPa) / 显式剪切模量')
    nu: float = Field(..., ge=0, lt=0.5, description="泊松比；弹性杆系要求小于0.5 / Poisson ratio, less than 0.5 for elastic members")
    rho: Optional[float] = Field(default=None, gt=0, description="密度 (kg/m³)，自重或密度质量来源时必需")
    fy: Optional[float] = Field(default=None, gt=0, description="屈服强度 (MPa)")
    grade: Optional[str] = Field(
        default=None,
        description="规范材料等级, e.g. 'C30', 'HRB400', 'Q355'",
    )
    category: Optional[Literal["concrete", "rebar", "steel", "other"]] = Field(
        default=None, description="材料类别"
    )
    extra: Dict[str, Any] = Field(default_factory=dict)
    design: Optional[MaterialDesign] = None

    @model_validator(mode='before')
    @classmethod
    def migrate_design(cls, value):
        value = migrate_design_fields(value, 'material')
        if isinstance(value, dict) and value.get('type') in {'steel', 'concrete', 'rebar', 'other'}:
            # Historical imports used type for the material category. Preserve
            # that explicit identity before Pydantic discards unknown fields.
            if value.get('category') not in (None, value['type']):
                raise ValueError('Material category/type conflict / 材料类别冲突')
            value['category'] = value.pop('type')
        return value

    @model_validator(mode='after')
    def check_modulus_units(self):
        # Moduli are in MPa. A value given in kPa or Pa (e.g. 200 GPa written as
        # 2e8) still solves, but every displacement is 1000x too small.
        low, high = MODULUS_RANGE_MPA.get(self.category, MODULUS_RANGE_MPA[None])
        if not low <= self.E <= high:
            raise ValueError(
                f'Material {self.id}: E = {self.E:g} MPa is outside {low:g}-{high:g} MPa'
                f' for {self.category or "any material"}. E is in MPa: 200 GPa is 200000.'
                f' / 材料 {self.id}：弹性模量以 MPa 计（200 GPa 即 200000），{self.E:g} 超出合理范围'
            )
        if self.G is not None and self.G > self.E:
            raise ValueError(
                f'Material {self.id}: G = {self.G:g} MPa exceeds E; both are in MPa.'
                f' / 材料 {self.id}：剪切模量大于弹性模量，二者均以 MPa 计'
            )
        return self


# Plausible elastic moduli in MPa; the open range covers timber to tungsten.
MODULUS_RANGE_MPA = {
    'steel': (150_000, 250_000),
    'rebar': (150_000, 250_000),
    'concrete': (10_000, 60_000),
    None: (100, 1_000_000),
}
MODULUS_RANGE_MPA['other'] = MODULUS_RANGE_MPA[None]


class SectionV2(BaseModel):
    """截面 / Section — extended from V1 with parametric shapes.

    V2.2 uses one reviewed numerical source. Explicit geometry and section
    properties must agree; catalog names cannot silently replace them. Historical
    inputs remain readable, while new solves enforce the same physical validation.
    """

    id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)

    # Legacy type string (kept for backward compat; prefer shape.kind)
    type: str = Field(
        ..., min_length=1,
        description="e.g. 'rectangular', 'circular', 'I', 'H', 'box', 'custom'",
    )
    _canonical_type = field_validator('type', mode='before')(canonical_section_kind)

    # Parametric shape (V2 preferred)
    purpose: Optional[SECTION_PURPOSE] = Field(
        default=None,
        description="截面用途，用于引擎选择建模 API（beam/column/wall/slab/brace/other）",
    )
    shape: Optional[SectionShape] = Field(
        default=None,
        description=(
            "参数化截面几何。purpose='wall' 时只需 kind='rectangular' + T (厚度 mm)。"
            "几何与显式属性必须一致；不能同时声明未校准型钢目录来源。"
        ),
    )
    standard_steel_name: Optional[str] = Field(
        default=None,
        description=(
            "国标型钢名称, e.g. 'HN400x200', 'HW200x200', 'L100x10'。"
            "对应 PKPM SetStandSteelSect(name, shape_code)。"
            "目录映射必须先校准；不得覆盖 shape 或 properties。"
        ),
    )

    # Legacy convenience dimensions (all in mm)
    properties: Dict[str, Any] = Field(default_factory=dict, json_schema_extra={
        'properties': {
            key: {'type': 'number', 'exclusiveMinimum': 0, 'x-unit': unit}
            for key, unit in SECTION_PROPERTY_UNITS.items()
        },
    })
    width: Optional[float] = Field(default=None, gt=0, description="截面宽度 b (mm)")
    height: Optional[float] = Field(default=None, gt=0, description="截面高度 h (mm)")
    diameter: Optional[float] = Field(default=None, gt=0, description="直径 d (mm)")
    thickness: Optional[float] = Field(default=None, gt=0, description="壁厚 t (mm)")

    extra: Dict[str, Any] = Field(default_factory=dict)

# ---------------------------------------------------------------------------
# Wall and slab openings
# ---------------------------------------------------------------------------

class WallOpening(BaseModel):
    """墙洞 / Opening in a wall element.

    Coordinates are relative to the wall element's local system:
      x_offset — horizontal distance from wall i-node (m)
      z_offset — vertical distance from the story bottom elevation (m)
    """

    id: str = Field(..., min_length=1)
    wall_element_id: str = Field(..., description="所在墙单元 id")
    x_offset: float = Field(..., ge=0, description="洞口水平偏移（距 i 节点，m）")
    z_offset: float = Field(..., ge=0, description="洞口底部垂直偏移（距楼层底，m）")
    width: float = Field(..., gt=0, description="洞口宽度 (m)")
    height: float = Field(..., gt=0, description="洞口高度 (m)")
    extra: Dict[str, Any] = Field(default_factory=dict)


class SlabOpening(BaseModel):
    """板洞 / Opening in a floor slab."""

    id: str = Field(..., min_length=1)
    story_id: str = Field(..., description="所在楼层 id")
    x: float = Field(..., description="洞口中心 X 坐标 (m)")
    y: float = Field(..., description="洞口中心 Y 坐标 (m)")
    width: float = Field(..., gt=0, description="洞口宽度 X 方向 (m)")
    depth: float = Field(..., gt=0, description="洞口深度 Y 方向 (m)")
    shape: Literal["rectangular", "circular"] = Field(
        default="rectangular", description="洞口形状"
    )
    extra: Dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Load case / combination
# ---------------------------------------------------------------------------

class LoadCaseV2(BaseModel):
    """荷载工况 / Load case."""

    id: str = Field(..., min_length=1)
    type: Literal[
        "dead", "live", "wind", "seismic",
        "temperature", "settlement", "crane",
        "snow", "other",
    ] = "other"
    kind: Optional[Literal["permanent", "variable", "accidental"]] = Field(
        default=None,
        description=(
            "荷载种类（GB50009/EN1990 分类）: "
            "permanent=永久, variable=可变, accidental=偶然"
        ),
    )
    loads: List[Dict[str, Any]] = Field(
        default_factory=list,
        description="Actual signed loads in this case, not just a case label / 本工况实际荷载，保留方向和位置",
        json_schema_extra={"items": {
            "type": "object",
            "description": (
                "Nodal: type=nodal, node, fx/fy/fz (kN), mx/my/mz (kN*m). "
                "Member point: type=point, element, position (m from i end), fx/fy/fz/mx/my/mz. "
                "Member line: type=distributed, element, wx/wy/wz (kN/m), optional start/end (m). "
                'Piecewise line: distribution="piecewise_linear", points=[{"position":0,"wz":0},'
                '{"position":1,"wz":-10}]. Point position is a fraction (0..1) of the FULL member '
                'length, not metres or a fraction of start/end; points must increase strictly and '
                'cover start/end (default full member). Each point uses signed wx/wy/wz in kN/m; '
                'omitted components are zero. Do not use x or wz_start/wz_end. '
                'Unknown load fields are rejected; metadata belongs in source, description, extra or metadata. '
                'For PWL put all intensities in points, without scalar or directional aliases. '
                "Target exactly one node or element; keep signed components. "
                "节点荷载指定node；跨内集中力指定element和position；线载指定element和起止位置。"
            ),
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "type": {"type": "string", "description": "nodal, point or distributed; other types require engine support / 其他类型须引擎支持"},
                "node": {"type": "string", "minLength": 1},
                "element": {"type": "string", "minLength": 1},
                "reference_frame": {"enum": ["global", "element-local"]},
                "distribution": {"enum": ["uniform", "piecewise_linear"], "description": "Required as piecewise_linear whenever points are supplied / 有 points 时必须指定 piecewise_linear"},
                "points": {"type": "array", "minItems": 2, "description": "Strictly increasing full-member fractions; start/end remain metres / position 为全杆长比例，start/end 仍为米", "items": {
                    "type": "object", "required": ["position"], "additionalProperties": False,
                    "anyOf": [{"required": [k]} for k in ("wx", "wy", "wz")],
                    "properties": {"position": {"type": "number", "minimum": 0, "maximum": 1},
                                   "unit": {"const": "kN/m"}, "units": {"type": "object"},
                                   **{key: {"type": "string"} for name in ("force", "moment", "distributed", "length", "position", "displacement", "rotation") for key in (name + "_unit", name + "Unit")},
                                   **{k: {"type": "number", "x-unit": "kN/m"} for k in ("wx", "wy", "wz")}},
                }},
                **{key: {"type": "number", "x-unit": unit} for key, unit in {
                    "fx": "kN", "fy": "kN", "fz": "kN", "mx": "kN*m", "my": "kN*m", "mz": "kN*m",
                    "wx": "kN/m", "wy": "kN/m", "wz": "kN/m", "position": "m", "start": "m", "end": "m",
                }.items()},
            },
        }},
    )
    description: Optional[str] = None
    extra: Dict[str, Any] = Field(default_factory=dict)


class LoadCombinationV2(BaseModel):
    """荷载组合 / Load combination — with code reference."""

    id: str = Field(..., min_length=1)
    factors: Dict[str, float] = Field(default_factory=dict)
    combination_type: Optional[Literal["uls", "sls", "accidental"]] = Field(
        default=None,
        description="组合类型: 承载能力极限状态 / 正常使用极限状态 / 偶然",
    )
    code_reference: Optional[str] = Field(
        default=None, description="规范条文号"
    )
    extra: Dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Analysis control
# ---------------------------------------------------------------------------

class AnalysisControl(BaseModel):
    """分析控制参数 / Analysis control settings."""

    model_config = ConfigDict(extra='forbid')

    p_delta: bool = Field(default=False, description="考虑 P-Δ 效应")
    rigid_floor: bool = Field(default=True, description="刚性楼板假定")
    self_weight: Optional[bool] = Field(default=None, description="显式自重开关 / explicit self-weight setting")
    self_weight_case_id: Optional[str] = Field(default=None, min_length=1,
        description="接收自重的源工况；省略时取唯一恒载工况或全模型仅有的other分析工况 / source case receiving self weight; default: unique dead case, or the model's sole unclassified (other) case")
    gravity_m_s2: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False,
        description="重力加速度，m/s²；默认9.80665 / gravitational acceleration, default 9.80665 m/s²")
    gravity_direction: Optional[Literal['x', '-x', 'y', '-y', 'z', '-z']] = Field(default=None,
        description="全局重力方向；默认-z / global gravity direction, default -z")
    mass_source: Optional[Literal['nodal', 'member-density', 'floor-seismic']] = Field(default=None,
        description="动力质量来源；nodal 与杆件密度互斥 / mutually exclusive dynamic mass source")
    mass_directions: Optional[List[Literal['x', 'y', 'z']]] = Field(default=None, min_length=1,
        description='Global translational mass directions / 全局平动质量方向')

    @model_validator(mode='after')
    def validate_mass_directions(self):
        if self.mass_directions and len(set(self.mass_directions)) != len(self.mass_directions):
            raise ValueError('mass_directions cannot contain duplicates')
        return self
    rigid_offsets: Optional[bool] = Field(default=None, description="自动刚域开关 / automatic rigid offsets")
    construction_stage: Optional[bool] = Field(default=None, description="施工阶段分析 / construction-stage analysis")
    period_reduction_factor: Optional[float] = Field(
        default=None, ge=0, le=1.0,
        description="周期折减系数",
    )
    accidental_eccentricity: Optional[float] = Field(
        default=None, ge=0,
        description="偶然偏心比",
    )
    consideration_torsion: bool = Field(
        default=True, description="考虑扭转耦联"
    )
    modal_count: Optional[int] = Field(
        default=None, gt=0,
        description="振型数",
    )

    # Extended fields for commercial engines (PKPM / YJK)
    basement_count: Optional[int] = Field(
        default=None, ge=0,
        description="地下室层数，对应 PKPM SysInfoDetail.UnderGroundFloorNum",
    )
    vibration_mode_method: Optional[Literal["ritz", "subspace", "lanczos"]] = Field(
        default=None,
        description="振型计算方法",
    )
    live_load_reduction: Optional[bool] = Field(
        default=None,
        description="活荷载折减，对应 PKPM SysInfoDetail.LiveLoadReductionFlag",
    )
    structure_importance_factor: Optional[float] = Field(
        default=None, gt=0,
        description="结构重要性系数 γ0，对应 PKPM SysInfoDetail.StructureImportanceFactor",
    )
    damping_ratio_wind: Optional[float] = Field(
        default=None, ge=0, le=1.0,
        description="风振计算阻尼比（可与 SiteSeismicParams.damping_ratio 不同）",
    )
    design_params: Dict[str, Any] = Field(
        default_factory=dict,
        description="引擎专用扩展设计参数，e.g. {'pkpm': {'satwe_params': {...}}}",
    )
    extra: Dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Root model
# ---------------------------------------------------------------------------

class CoordinateSystemV2(BaseModel):
    """Canonical global coordinate and DOF contract.

    StructureClaw uses a right-handed global Z-up system.  Two-dimensional
    structures are represented only in the global X-Z plane; Y is their
    out-of-plane axis.
    """

    semantics: Literal["global-z-up"]
    version: Literal[1]
    dimension: Literal["2d", "3d"]
    # A 3-D model has no plane; JSON exports may omit its null value.
    # The validator below still requires an explicit X-Z plane for 2-D.
    plane: Optional[Literal["xz"]] = None
    dof_order: List[Literal["ux", "uy", "uz", "rx", "ry", "rz"]] = Field(
        ...,
        min_length=6,
        max_length=6,
    )

    @model_validator(mode="after")
    def validate_dimension_plane(self) -> "CoordinateSystemV2":
        expected_order = ["ux", "uy", "uz", "rx", "ry", "rz"]
        if list(self.dof_order) != expected_order:
            raise ValueError(f"dof_order must be {expected_order}")
        if self.dimension == "2d" and self.plane != "xz":
            raise ValueError("Canonical 2-D structures must use the global X-Z plane")
        if self.dimension == "3d" and self.plane is not None:
            raise ValueError("Three-dimensional structures cannot declare a 2-D plane")
        return self

class NodalForceHistory(BaseModel):
    """Global nodal action in kN or kN.m, time in s / 全局节点荷载时程"""
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False, strict=True)

    node: str = Field(min_length=1)
    dof: Literal['ux', 'uy', 'uz', 'rx', 'ry', 'rz']
    times: List[float] = Field(min_length=2)
    values: List[float] = Field(min_length=2)

    @model_validator(mode='after')
    def check_record(self):
        if len(self.times) != len(self.values) or self.times[0] != 0 or self.values[0] != 0:
            raise ValueError('Match times and values, starting at (0,0) / 时刻与荷载须等长且从零开始')
        if any(a >= b for a, b in zip(self.times, self.times[1:])):
            raise ValueError('Times must increase strictly / 时刻须严格递增')
        return self


class NodalSpring(BaseModel):
    """Fixed-ground spring / 连接固定地面的节点弹簧"""
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)

    id: str = Field(min_length=1)
    node: str = Field(min_length=1)
    dof: Literal['ux', 'uy', 'uz', 'rx', 'ry', 'rz']
    stiffness: float = Field(gt=0, strict=True, description="kN/m or kN.m/rad / 平动或转动刚度")
    compression: Optional[int] = Field(default=None, strict=True,
        description="Sign of closing displacement, ±1 / 闭合位移符号，省略表示双向")

    @field_validator('compression')
    @classmethod
    def check_sign(cls, value):
        if value not in (-1, 1):
            raise ValueError("Expected -1 or 1 / 受压方向应为 -1 或 1")
        return value


class StructureModelV2(BaseModel):
    """Unified structural analysis JSON schema V2.

    Covers the core parameters required by OpenSeesPy, PKPM, YJK, and other
    mainstream structural analysis engines.  Migrated V1 payloads receive an
    explicit typed coordinate contract before V2 validation.
    """

    schema_version: Literal["2.0.0", "2.1.0", "2.2.0"] = Field(default="2.2.0")
    unit_system: str = Field(default="SI")
    coordinate_system: CoordinateSystemV2
    source_frame: Optional[Union[Literal['y-up', 'z-up'], Dict[str, str]]] = Field(
        default=None, exclude=True,
        description='Declared source axes, mapped once to global Z-up; e.g. {x:x,y:z,z:-y} / 声明源坐标轴，由系统统一转换为 Z 向上')

    @model_validator(mode='before')
    @classmethod
    def map_declared_source_frame(cls, value):
        if isinstance(value, dict) and value.get('source_frame') is not None:
            from .migrations import ensure_v2_dict
            return ensure_v2_dict(value)
        return value

    # --- NEW in V2 ---
    project: Optional[ProjectInfo] = None
    structure_system: Optional[StructureSystem] = None
    site_seismic: Optional[SiteSeismicParams] = None
    wind: Optional[WindParams] = None
    stories: List[StoryDef] = Field(default_factory=list)
    analysis_control: Optional[AnalysisControl] = None

    # Openings
    wall_openings: List[WallOpening] = Field(default_factory=list)
    slab_openings: List[SlabOpening] = Field(default_factory=list)

    # --- Carried from V1 (extended models) ---
    nodes: List[NodeV2] = Field(default_factory=list)
    nodal_springs: List[NodalSpring] = Field(default_factory=list)

    @model_validator(mode='after')
    def validate_springs(self):
        if not self.nodal_springs:
            return self
        nodes = {n.id for n in self.nodes}
        seen = set()
        for spring in self.nodal_springs:
            if spring.id in seen:
                raise ValueError(f"Duplicate spring / 弹簧编号重复: {spring.id}")
            seen.add(spring.id)
            if spring.node not in nodes:
                raise ValueError(f"Unknown spring node / 未知弹簧节点: {spring.node}")
        return self

    elements: List[ElementV2] = Field(default_factory=list)
    materials: List[MaterialV2] = Field(default_factory=list)
    sections: List[SectionV2] = Field(default_factory=list)
    load_cases: List[LoadCaseV2] = Field(default_factory=list)
    load_combinations: List[LoadCombinationV2] = Field(default_factory=list)

    metadata: Dict[str, Any] = Field(default_factory=dict)
    extensions: Dict[str, Any] = Field(
        default_factory=dict,
        description="Engine-specific extension fields, e.g. {'pkpm': {...}}",
    )

    @model_validator(mode='before')
    @classmethod
    def migrate_section_shear_modulus(cls, value):
        if not isinstance(value, dict):
            return value
        value = deepcopy(value)
        materials = {m.get('id'): m for m in value.get('materials', []) if isinstance(m, dict)}
        sections = {s.get('id'): s for s in value.get('sections', []) if isinstance(s, dict)}
        transferred = set()
        for element in value.get('elements', []):
            if not isinstance(element, dict):
                continue
            section, material = sections.get(element.get('section'), {}), materials.get(element.get('material'))
            props = section.get('properties') or {}
            if material is None or 'G' not in props:
                continue
            existing = material.get('G', (material.get('extra') or {}).get('G'))
            if existing is not None and existing != props['G']:
                raise ValueError(f"Material '{material.get('id')}' G conflicts with section '{section.get('id')}' properties.G")
            material['G'] = props['G']
            transferred.add(section.get('id'))
        for section in sections.values():
            if isinstance(section.get('properties'), dict) and 'G' in section['properties']:
                legacy_g = section['properties'].pop('G')
                if section.get('id') not in transferred:
                    section['extra'] = {**(section.get('extra') or {}), 'unassigned_legacy_G': {
                        'value': legacy_g, 'unit': 'MPa', 'source': 'properties.G'}}
        return value

    @model_validator(mode="after")
    def validate_references(self) -> "StructureModelV2":
        """Cross-reference validation across all entity collections."""
        if self.analysis_control is None or self.analysis_control.self_weight is not False:
            missing_density = [material.id for material in self.materials if material.rho is None]
            if missing_density:
                raise ValueError(f"Density rho is required for self-weight; materials: {missing_density}. Explicitly disable self_weight for density-free elastic statics.")
        declared_dimension = self.coordinate_system.dimension
        if self.schema_version == '2.2.0':
            for section in self.sections:
                validate_section_physics(section)

        metadata_semantics = self.metadata.get("coordinateSemantics")
        if metadata_semantics not in {None, "global-z-up"}:
            raise ValueError(
                f"metadata.coordinateSemantics '{metadata_semantics}' conflicts with the canonical contract"
            )
        metadata_version = self.metadata.get("coordinateContractVersion")
        if metadata_version not in {None, 1}:
            raise ValueError(
                f"metadata.coordinateContractVersion '{metadata_version}' conflicts with the canonical contract"
            )
        metadata_dimension = self.metadata.get("frameDimension")
        if metadata_dimension is not None and metadata_dimension not in {"2d", "3d"}:
            raise ValueError("metadata.frameDimension must be '2d' or '3d'")
        if metadata_dimension is not None and metadata_dimension != declared_dimension:
            raise ValueError(
                f"metadata.frameDimension '{metadata_dimension}' conflicts with coordinate_system.dimension "
                f"'{declared_dimension}'"
            )

        self.metadata = {
            **self.metadata,
            "coordinateSemantics": "global-z-up",
            "coordinateContractVersion": 1,
            "frameDimension": declared_dimension,
        }

        if declared_dimension == "2d":
            for node in self.nodes:
                if abs(float(node.y)) > 1e-9:
                    raise ValueError(
                        f"Node '{node.id}' has non-zero global Y in a canonical X-Z 2-D model"
                    )

        node_ids = {n.id for n in self.nodes}
        nodes_by_id = {node.id: node for node in self.nodes}
        material_ids = {m.id for m in self.materials}
        section_ids = {s.id for s in self.sections}
        story_ids = {s.id for s in self.stories} if self.stories else set()
        element_ids = {e.id for e in self.elements}

        for collection_name, values in (
            ("node", [node.id for node in self.nodes]),
            ("element", [element.id for element in self.elements]),
            ("material", [material.id for material in self.materials]),
            ("section", [section.id for section in self.sections]),
            ("load case", [load_case.id for load_case in self.load_cases]),
        ):
            if len(values) != len(set(values)):
                raise ValueError(f"Duplicate {collection_name} id")

        for elem in self.elements:
            if elem.type in {"beam", "column", "timoshenko-beam", "truss", "brace", "link"} and len(elem.nodes) != 2:
                raise ValueError(f"Line element '{elem.id}' must reference exactly two nodes")
            rotation = float(elem.rotation_angle or 0.0)/90
            if declared_dimension == "2d" and abs(rotation-round(rotation)) > 1e-9:
                raise ValueError(
                    f"Element '{elem.id}' 2-D section rotation must be a multiple of 90 degrees; use 3-D for coupled non-principal bending"
                )
            for node_id in elem.nodes:
                if node_id not in node_ids:
                    raise ValueError(
                        f"Element '{elem.id}' references unknown node '{node_id}'"
                    )
            if len(set(elem.nodes)) != len(elem.nodes):
                raise ValueError(f"Element '{elem.id}' contains duplicate node references")
            if len(elem.nodes) >= 2 and all(node_id in nodes_by_id for node_id in elem.nodes[:2]):
                start = nodes_by_id[elem.nodes[0]]
                end = nodes_by_id[elem.nodes[1]]
                length = math.sqrt(
                    (float(end.x) - float(start.x)) ** 2
                    + (float(end.y) - float(start.y)) ** 2
                    + (float(end.z) - float(start.z)) ** 2
                )
                if length <= 1e-9:
                    raise ValueError(f"Element '{elem.id}' has zero length")
            if elem.offsets is not None:
                for key, value in elem.offsets.items():
                    if not math.isfinite(float(value)):
                        raise ValueError(f"Element '{elem.id}' offset '{key}' must be finite")
            if elem.material not in material_ids:
                raise ValueError(
                    f"Element '{elem.id}' references unknown material '{elem.material}'"
                )
            if elem.section not in section_ids:
                raise ValueError(
                    f"Element '{elem.id}' references unknown section '{elem.section}'"
                )
            if elem.type == 'timoshenko-beam':
                props = next(s.properties for s in self.sections if s.id == elem.section)
                for key in ('Avy', 'Avz'):
                    value = props.get(key)
                    if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                        raise ValueError(
                            f"Element '{elem.id}' requires section {key} > 0 in m2, including kappa / "
                            f"剪切柔度梁截面必须显式给出含剪切修正系数的正抗剪面积 {key}（m²）"
                        )
            if elem.story and elem.story not in story_ids:
                raise ValueError(
                    f"Element '{elem.id}' references unknown story '{elem.story}'"
                )

        reference_vectors = self.metadata.get("elementReferenceVectors")
        if reference_vectors is not None:
            if declared_dimension == "2d":
                raise ValueError(
                    "Canonical 2-D local axes are fixed; elementReferenceVectors are not allowed"
                )
            if not isinstance(reference_vectors, dict):
                raise ValueError("metadata.elementReferenceVectors must be an object")
            for element_id, raw_vector in reference_vectors.items():
                normalized_id = str(element_id)
                element = next((item for item in self.elements if item.id == normalized_id), None)
                if element is None:
                    raise ValueError(f"Reference vector targets unknown element '{normalized_id}'")
                if not isinstance(raw_vector, list) or len(raw_vector) != 3:
                    raise ValueError(
                        f"Element '{normalized_id}' reference vector must contain three finite numbers"
                    )
                try:
                    vector = [float(value) for value in raw_vector]
                except (TypeError, ValueError) as error:
                    raise ValueError(
                        f"Element '{normalized_id}' reference vector must contain three finite numbers"
                    ) from error
                if not all(math.isfinite(value) for value in vector):
                    raise ValueError(
                        f"Element '{normalized_id}' reference vector must contain three finite numbers"
                    )
                start = nodes_by_id[element.nodes[0]]
                end = nodes_by_id[element.nodes[1]]
                direction = [
                    float(end.x) - float(start.x),
                    float(end.y) - float(start.y),
                    float(end.z) - float(start.z),
                ]
                vector_length = math.sqrt(sum(value * value for value in vector))
                direction_length = math.sqrt(sum(value * value for value in direction))
                cross = [
                    vector[1] * direction[2] - vector[2] * direction[1],
                    vector[2] * direction[0] - vector[0] * direction[2],
                    vector[0] * direction[1] - vector[1] * direction[0],
                ]
                cross_length = math.sqrt(sum(value * value for value in cross))
                if (
                    vector_length <= 1e-9
                    or cross_length / (vector_length * direction_length) <= 1e-9
                ):
                    raise ValueError(
                        f"Element '{normalized_id}' reference vector cannot be zero or parallel to its axis"
                    )

        for node in self.nodes:
            if node.story and node.story not in story_ids:
                raise ValueError(
                    f"Node '{node.id}' references unknown story '{node.story}'"
                )

        load_case_ids = {lc.id for lc in self.load_cases}
        from structure_protocol.load_contract import validate_load_contract
        for load_case in self.load_cases:
            for load in load_case.loads:
                validate_load_contract(load)
                reference_frame = load.get("reference_frame", "global")
                if reference_frame not in {"global", "element-local"}:
                    raise ValueError(
                        f"Load in '{load_case.id}' has invalid reference_frame '{reference_frame}'"
                    )
                load["reference_frame"] = reference_frame
                node_ref = _resolve_entity_alias(
                    load, ("node", "nodeId", "node_id"), "Nodal load target"
                )
                element_ref = _resolve_entity_alias(
                    load, ("element", "elementId", "element_id"), "Member load target"
                )
                if (node_ref is None) == (element_ref is None):
                    raise ValueError("Every structural load must target exactly one node or element")
                if node_ref is not None and node_ref not in node_ids:
                    raise ValueError(f"Load in '{load_case.id}' references unknown node '{node_ref}'")
                if element_ref is not None and element_ref not in element_ids:
                    raise ValueError(f"Load in '{load_case.id}' references unknown element '{element_ref}'")
                legacy_component_names = [
                    key for key in (
                        "Fx", "Fy", "Fz", "Mx", "My", "Mz",
                        "momentX", "momentY", "momentZ",
                    )
                    if key in load
                ]
                if legacy_component_names:
                    raise ValueError(
                        "V2 load components must use lowercase fx/fy/fz/mx/my/mz: "
                        + ", ".join(legacy_component_names)
                    )
                if node_ref is not None and any(key in load for key in ("wx", "wy", "wz")):
                    raise ValueError(
                        "Nodal loads must use fx/fy/fz and mx/my/mz, not member-load w components"
                    )
                if element_ref is not None and load.get("type") != "point" and any(
                    key in load for key in ("fx", "fy", "fz", "mx", "my", "mz", "forces")
                ):
                    raise ValueError(
                        "Member loads must use wx/wy/wz, not nodal force or moment components"
                    )
                for key in (
                    "fx", "fy", "fz", "mx", "my", "mz",
                    "wx", "wy", "wz",
                    "position", "start", "end", "ux", "uy", "uz", "rx", "ry", "rz",
                ):
                    if key not in load or load.get(key) is None:
                        continue
                    try:
                        numeric_value = float(load[key])
                    except (TypeError, ValueError) as error:
                        raise ValueError(f"Load component '{key}' must be finite") from error
                    if not math.isfinite(numeric_value):
                        raise ValueError(f"Load component '{key}' must be finite")
                forces = load.get("forces")
                if forces is not None:
                    if any(
                        key in load
                        for key in (
                            "fx", "fy", "fz", "mx", "my", "mz",
                            "value", "magnitude", "direction", "axis",
                        )
                    ):
                        raise ValueError(
                            "Nodal load forces cannot be combined with component or directional aliases"
                        )
                    if not isinstance(forces, list) or len(forces) != 6:
                        raise ValueError("Load forces must contain [fx, fy, fz, mx, my, mz]")
                    try:
                        numeric_forces = [float(value) for value in forces]
                    except (TypeError, ValueError) as error:
                        raise ValueError("Load forces must contain six finite values") from error
                    if not all(math.isfinite(value) for value in numeric_forces):
                        raise ValueError("Load forces must contain six finite values")
                is_distributed = (
                    str(load.get("type", "")).lower() == "distributed"
                    or element_ref is not None
                )
                if reference_frame == "element-local" and not is_distributed:
                    raise ValueError("Only member loads may use reference_frame='element-local'")
                if declared_dimension == "2d" and reference_frame == "global":
                    inactive_values = {
                        "fy": load.get("fy", 0.0),
                        "mx": load.get("mx", 0.0),
                        "mz": load.get("mz", 0.0),
                        "wy": load.get("wy", 0.0),
                    }
                    if isinstance(forces, list) and len(forces) >= 6:
                        inactive_values.update({
                            "forces[1]": forces[1],
                            "forces[3]": forces[3],
                            "forces[5]": forces[5],
                        })
                    nonzero = [
                        key for key, value in inactive_values.items()
                        if abs(float(value or 0.0)) > 1e-9
                    ]
                    if nonzero:
                        raise ValueError(
                            "Out-of-plane load components are not allowed in a canonical X-Z 2-D model: "
                            + ", ".join(nonzero)
                        )
                if declared_dimension == "2d" and reference_frame == "element-local":
                    rotation = next(e.rotation_angle or 0 for e in self.elements if e.id == element_ref)
                    inactive = ('wz','fz','mx','my') if round(rotation/90)%2 else ('wy','fy','mx','mz')
                    if any(abs(float(load.get(k, 0.0) or 0.0)) > 1e-9 for k in inactive):
                        raise ValueError(
                            "Local member load has an out-of-plane component after section rotation"
                        )

        for combo in self.load_combinations:
            for case_id in combo.factors:
                if case_id not in load_case_ids:
                    raise ValueError(
                        f"LoadCombination '{combo.id}' references unknown load case '{case_id}'"
                    )

        for opening in self.wall_openings:
            if opening.wall_element_id not in element_ids:
                raise ValueError(
                    f"WallOpening '{opening.id}' references unknown element '{opening.wall_element_id}'"
                )

        for opening in self.slab_openings:
            if opening.story_id not in story_ids:
                raise ValueError(
                    f"SlabOpening '{opening.id}' references unknown story '{opening.story_id}'"
                )

        return self
