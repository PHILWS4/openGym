# 学期时段数据契约（TASK-009 / T-1）

状态：实现草案，等待人工测试与评审。本文和纯函数模块属于 TASK-009；存储接入、页面和 Coach 建议分别在 TASK-010、011、012/013 完成。

## 数据结构

计划在用户状态 `S` 中存放 `termPeriods` 数组及 `termTimeZone`（IANA 时区，如 `Asia/Shanghai`）。本次不修改现有用户状态或同步机制。

```json
{
  "termTimeZone": "Asia/Shanghai",
  "termPeriods": [
    {"id": "period-uuid", "type": "exam", "start": "2026-12-02", "end": "2026-12-04", "note": "期末考试"}
  ]
}
```

- `id`：调用方新增时生成并保持稳定，可使用 `crypto.randomUUID()`；1～80 位字母、数字、下划线或连字符；列表中不得重复。
- `type`：`exam` 考试周、`holiday` 假期、`competition` 比赛周、`busy` 繁忙日。中文显示由后续页面做本地化。
- `start` / `end`：真实公历日期，严格 `YYYY-MM-DD`，年份 0001～9999，不保存为午夜时间戳。
- `note`：可省略，缺省空字符串，最多 500 个 JavaScript 字符串长度单位；校验后去除首尾空白。
- 允许同一天开始结束；拒绝逆序和不存在的日期。不自动交换日期、合并记录或截断备注。
- 旧账号没有 `termPeriods` 时视为 `[]`；明确的 `null`、错误类型或损坏记录必须报错，不静默丢弃。

## 日期与重叠

1. 起止日均包含：12/2～12/4 在 12/4 仍有效，12/5 才过期。
2. `termDateAt(now, timeZone)` 用显式传入的时间戳与用户时区计算今天，禁止回退服务器默认时区。持久化接入时，首次设置取设备 IANA 时区并保存；不借用提醒功能的时区。旅行或更换时区需由后续设置流程明确处理。
3. 同一时间戳在上海和洛杉矶可能属于不同日期，状态也可能不同。
4. 重叠时段全部保留，包括同类重叠；两个时段共享某个端点也算重叠，相邻但不相交的日期不算。
5. 本模块不设“假期覆盖考试周”等优先级，也不计算减量幅度。后续 Coach 必须同时看到仍有效的约束；有冲突时明确解释或询问，不能静默丢弃。
6. 默认选择当前有效时段及今天之后 14 个日历日内开始的时段（含第 14 天）；长时段只要今天有效也保留。排序依次按开始、结束、ID，返回新对象，不修改输入。
7. 到期只表示约束结束；恢复训练建议属于 TASK-014，任何计划写入仍须用户确认。

## 模块接口

唯一实现：`api/coach/core/term-periods.js`，不依赖 Node 专用 API，可由前端直接导入（项目已有共享 core 模式）。

| 接口 | 返回/错误契约 |
|---|---|
| `isTermDate(value)` | 日期是否合法的布尔值 |
| `validateTermPeriod(value)` | `{ok:true,value}` 或 `{ok:false,errors:[{field,code}]}` |
| `validateTermPeriods(values)` | 同上；条目错误另带 `index`；检查重复 ID |
| `termDateAt(now,timeZone)` | 用户日期；非法时间/时区抛错 |
| `termPeriodStatus(period,today)` | `upcoming` / `active` / `expired` |
| `termPeriodsOverlap(a,b)` | 闭区间是否相交 |
| `selectTermPeriods(values,today,lookaheadDays=14)` | `{today,until,active,upcoming}`；窗口可为 0～366 个整数日 |

校验错误码：`invalid_object`、`invalid_id`、`invalid_type`、`invalid_date`、`reversed_range`、`invalid_note`、`invalid_array`、`duplicate_id`。状态/选择函数要求合法输入，失败抛出 TypeError/RangeError；页面提交和服务端保存应先用校验接口，分别展示错误及拒绝写入。

## 后续接入要求

- TASK-010：新增/删除时校验完整列表；使用当前用户的状态读写和同步机制，补齐同步时间戳、合并/删除处理及前后端一致性测试。不要凭增加一个状态字段就认为跨设备同步已完成。
- TASK-011：界面收集并保存时区和时段，显示字段错误，支持刷新及重新登录验证。
- TASK-012：生成计划/复盘时调用日期和选择函数，按既有 payload 白名单接入；备注作为不可信用户数据，不能当作系统指令。
- 本次不做课表文件导入、通知/主动问询或训练计划修改；课表格式另行明确。

## 用户执行验收

在本机终端运行以下命令，测试仅使用构造数据，不请求模型、不修改训练记录：

```sh
ssh opengym-dev 'docker compose -f /opt/opengym-dev/liweisi/dev.compose.yml exec -T api node --test test/term-periods.test.js'
```

预期：14 条测试通过、0 失败。涵盖四类时段、闰年/非法日期、逆序/同日、字段校验、旧账号/重复 ID、起止边界、跨时区、夏令时、重叠、14 日窗口、跨月跨年及输入不变性。

可在浏览器开发者工具控制台手动检查（打开本机开发预览 `http://localhost:15173`）：

```js
const rules = await import('/@fs/workspace/api/coach/core/term-periods.js');
const p = {id:'demo',type:'exam',start:'2026-12-02',end:'2026-12-04',note:''};
rules.termPeriodStatus(p, '2026-12-04'); // active
rules.termPeriodStatus(p, '2026-12-05'); // expired
rules.validateTermPeriod({...p,end:'2026-12-01'}); // ok:false, reversed_range
rules.termDateAt(Date.parse('2026-12-01T16:30:00Z'),'Asia/Shanghai'); // 2026-12-02
rules.selectTermPeriods([p,{...p,id:'holiday',type:'holiday'}],'2026-12-03').active.length; // 2
```

页面本身尚无新入口，属于预期；不要通过聊天问 Coach 是否支持时段来验收 TASK-009。测试结果回填后再申请代码评审、完成 TASK-009 的最终验收。
