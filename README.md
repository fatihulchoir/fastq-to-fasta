# FASTQ to FASTA

A web tool that converts sequencing output files (`.fastq`, `.fq`, or compressed `.gz`) to FASTA and calculates read statistics. Everything runs in the user's browser. No files are uploaded to a server.

Built to help process whole-genome sequencing (WGS) data from *Klebsiella pneumoniae* isolates (Illumina, Novogene).

## How to use

1. Open the page, then drag one or more FASTQ files into the upload box (for paired-end data, select the `_1` and `_2` files together).
2. Tick "Use read ID only" if you want shorter read names (this drops the text after the first space).
3. Click **Convert to FASTA**, then **Save FASTA** for each file.

Statistics per file: number of reads, total bases, mean read length and length range, GC content, N bases, Q20, Q30, and mean quality.

**Demo:** [fatihulchoir.github.io/fastq-to-fasta](https://fatihulchoir.github.io/fastq-to-fasta/)
