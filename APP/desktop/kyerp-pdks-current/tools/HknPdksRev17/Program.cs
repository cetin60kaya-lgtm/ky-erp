using System;
using System.Windows.Forms;

namespace QuickDataTool;

internal static class Program
{
	[STAThread]
	private static int Main(string[] args)
	{
		if (args.Length == 1 && args[0] == "--rev27-selftest")
		{
			try { MainForm.RunMonthlyReviewSelfTest(); return 0; }
			catch { return 27; }
		}
		string[] array = new string[6] { "KY_PDKS_DB_PATH", "KY_PDKS_DB_HOST", "KY_PDKS_DB_PORT", "KY_PDKS_DB_USER", "KY_PDKS_DB_PASSWORD", "KY_PDKS_DB_CHARSET" };
		foreach (string variable in array)
		{
			if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(variable)))
			{
				string? environmentVariable = Environment.GetEnvironmentVariable(variable, EnvironmentVariableTarget.User);
				if (!string.IsNullOrWhiteSpace(environmentVariable))
				{
					Environment.SetEnvironmentVariable(variable, environmentVariable);
				}
			}
		}
		ApplicationConfiguration.Initialize();
		CrashGuard.Install();
		using (PasswordGateForm passwordGateForm = new PasswordGateForm())
		{
			if (passwordGateForm.ShowDialog() != DialogResult.OK)
			{
				return 0;
			}
		}
		Application.Run(new MainForm());
		return 0;
	}
}
