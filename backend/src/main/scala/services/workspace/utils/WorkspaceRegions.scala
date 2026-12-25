package services.workspace.utils

import services.blueprint.objects.{FactoryLayout, Issue, Severity}
import services.workspace.objects.{BaseInstance, RegionWorkspace}

private[workspace] object WorkspaceRegions:
  private val knownRegions: Set[String] = Set("wuling", "valley4")
  private val templateRegions: Map[String, String] =
    WorkspaceDefaults.templates.map(template => template.id -> template.region).toMap

  def normalize(base: BaseInstance): FactoryLayout =
    base.layout.copy(region = Some(base.region))

  def issues(workspace: RegionWorkspace): List[Issue] =
    val workspaceIssues = Option.when(!knownRegions(workspace.region))(
      Issue("REGION-01", Severity.Reject, s"未知工作区地区：${workspace.region}。", None, Some(workspace.id))).toList
    val baseIssues = workspace.bases.flatMap { base =>
      def reject(rule: String, message: String): Issue =
        Issue(rule, Severity.Reject, message, None, Some(base.id))
      val unknown = Option.when(!knownRegions(base.region))(
        reject("REGION-01", s"基地 ${base.name} 使用未知地区：${base.region}。"))
      val template = templateRegions.get(base.templateId).filter(_ != base.region).map { expected =>
        reject("REGION-02", s"基地 ${base.name} 的模板 ${base.templateId} 属于 $expected，与基地地区 ${base.region} 冲突。")
      }
      val explicit = base.layout.region.flatMap { region =>
        if !knownRegions(region) then Some(reject("REGION-01", s"基地 ${base.name} 的布局使用未知地区：$region。"))
        else Option.when(region != base.region)(
          reject("REGION-03", s"基地 ${base.name} 的布局地区 $region 与基地地区 ${base.region} 冲突。"))
      }
      val mixed = Option.when(base.region != workspace.region)(
        reject("REGION-04", s"基地 ${base.name} 属于 ${base.region}，不能加入 ${workspace.region} 工作区。"))
      List(unknown, template, explicit, mixed).flatten
    }
    workspaceIssues ++ baseIssues
