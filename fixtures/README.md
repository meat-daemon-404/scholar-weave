# 测试与演示夹具（Fixtures）

> 本目录提供**合成测试夹具**（非正式教务原件），用于独立学业内核测试，原始规格见 [SPEC.md](https://github.com/meat-daemon-404/scholar-weave/blob/32c968003304b31491cfacdf555fb30f07cc32a9/SPEC.md) §6、§7.2.1 与 §13 的数值与校验场景，用于单元测试、集成测试。科研工作台的国赛复现实例见 [J12](../examples/J12.pdf)。

## 清单

- `ynu-opto-2025/`：云南大学 · 光电信息科学与工程（2025 级样板结构）
  - `program.json`：方案元数据（总学分 **147**、8 学期、缺省学期上限 28）
  - `modules.csv`：模块化结构（`GEN` 通识 **45.5** + `MAJ` 专业教育 **62.5** [`MAJ-BASE` 24 + `MAJ-REQ` 26.5 + `MAJ-SEL` 12 含 **5 选 3**] + `PRAC` 实践 **39** = **147.0**）
  - `courses.csv`：自洽课程全集，所有必选课与选修组合可完整满足 147.0 学分与各模块要求；覆盖 `autumn_only` / `spring_only` / `specified` / `every_term`，并包含 §13.2 用例所需的歧义课程（`大学英语（一）/（二）`、`高等数学（一）/（二）`）与关键课程（`数据结构`、`操作系统`、`学术论文写作`）
  - `prereqs.csv`：包含 `AND` 组、`OR` 组（`min_courses=1`）及多级先修链
  - `term_load_limits.csv`：第 1 学期上限 26，第 8 学期上限 20，其余默认 28
  - `course_slots.csv`：示例时间片（用于 R07 时间冲突单测与演示）
  - `sample-transcript.tsv`：可直接粘贴到 F3 成绩导入框的大一第 1–2 学期样板成绩（共 15 门 44 学分）
- `invalid-cycle-prereqs.csv`：故意包含先修环（`A -> B -> C -> A`）的负面测试夹具，用于 F2 导入自检拦截测试。
