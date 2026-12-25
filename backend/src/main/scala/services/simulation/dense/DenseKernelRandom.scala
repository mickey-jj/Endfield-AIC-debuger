package services.simulation.dense

import scala.annotation.tailrec

/** 对齐 MIT 上游 46b0491749740b232f9bc352a1990c6135a6c1b1 的 RecipeRandom。
  *
  * 使用 Long 保存无符号 32 位状态，使用 Int 执行与 JavaScript
  * 位运算一致的截断、异或和无符号右移。
  */
object DenseKernelRandom:
  val InitialSeed: Long = 0x6d2b79f5L

  private val UnsignedMask: Long = 0xffffffffL
  private val Denominator: Double = 4294967295.0

  def validSeed(seed: Long): Boolean =
    seed > 0L && seed <= UnsignedMask

  def nextSeed(seed: Long): Long =
    val value = seed.toInt
    val first = value ^ (value << 13)
    val second = first ^ (first >>> 17)
    val third = second ^ (second << 5)
    third.toLong & UnsignedMask

  def next(seed: Long): (Long, Double) =
    val updated = nextSeed(seed)
    (updated, (updated - 1L).toDouble / Denominator)

  /** 预生成加工阶段需要的样本，不提交随机源状态。 */
  def samples(seed: Long, count: Int): Vector[Double] =
    @tailrec
    def loop(
        current: Long,
        remaining: Int,
        accumulated: Vector[Double]
    ): Vector[Double] =
      if remaining <= 0 then accumulated
      else
        val (updated, sample) = next(current)
        loop(updated, remaining - 1, accumulated :+ sample)

    loop(seed, count, Vector.empty)

  /** 仅按加工阶段实际执行的随机选择次数提交状态。 */
  @tailrec
  def advance(seed: Long, consumed: Int): Long =
    if consumed <= 0 then seed
    else advance(nextSeed(seed), consumed - 1)
